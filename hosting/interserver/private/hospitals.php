<?php
declare(strict_types=1);

// Keep ZIP codes and provider IDs as strings, including leading zeroes.
// The editable fields are the same ones accepted by the original directory.
const CF_HOSPITAL_FIELDS = [
    'hospital_name', 'address', 'city', 'state', 'zip_code', 'county_name',
    'phone_number', 'hospital_type', 'hospital_ownership'
];
const CF_HOSPITAL_SEARCH = [
    'zip'=>'zip_code', 'city'=>'city', 'county'=>'county_name', 'state'=>'state',
    'type'=>'hospital_type', 'id'=>'provider_id', 'name'=>'hospital_name'
];

function cfHospitalView(array $row): array {
    $record = [
        '_id'=>($row['legacy_id']??'') !== '' ? $row['legacy_id'] : $row['provider_id'],
        'provider_id'=>(string)$row['provider_id'],
        'emergency_services'=>$row['emergency_services'] === null ? null : (bool)$row['emergency_services'],
        'location'=>[
            'latitude'=>$row['latitude'] === null ? null : (float)$row['latitude'],
            'longitude'=>$row['longitude'] === null ? null : (float)$row['longitude']
        ],
        'location_source'=>$row['location_source'],
        'edited'=>(bool)$row['edited'],
        'revision'=>(int)$row['revision'],
        'source_date'=>$row['source_date']
    ];
    foreach (CF_HOSPITAL_FIELDS as $field) $record[$field] = (string)$row[$field];
    if (isset($row['distance_miles'])) $record['distance_miles'] = (float)$row['distance_miles'];
    $facts = json_decode($row['facts'], true, 32, JSON_THROW_ON_ERROR);
    // The public source fields are read-only. Never expose import metadata.
    foreach (['cms_listed','reported_beds','certified_beds','overall_rating','birthing_friendly'] as $field)
        $record[$field] = $facts[$field] ?? null;
    return $record;
}

function cfHospitalText(mixed $value, int $max, bool $optional, string $error): string {
    // Match JavaScript string limits in UTF-16 units without requiring mbstring.
    if (!is_string($value) || strlen($value) > 4*$max ||
        preg_match('//u',$value) !== 1 ||
        preg_match_all('/./us',$value) + preg_match_all('/[\x{10000}-\x{10ffff}]/u',$value) > $max)
        problem(400,$error);
    $clean = preg_replace('/^[\s\x{FEFF}]+|[\s\x{FEFF}]+$/u','',$value);
    if (!$optional && $clean === '') problem(400,$error);
    return $clean;
}

function cfHospitalNumber(mixed $n): bool {
    return is_int($n) || (is_float($n) && is_finite($n));
}

function cfHospitalZip(PDO $db, string $zip): ?array {
    $row = sql($db,'SELECT latitude,longitude FROM cf_zip_areas WHERE zip_code=?',[substr($zip,0,5)])
        ->fetch(PDO::FETCH_ASSOC);
    if (!$row || $row['latitude'] === null || $row['longitude'] === null) return null;
    return [(float)$row['latitude'],(float)$row['longitude']];
}

function cfHospitalList(PDO $db, string $query, array $params, string $order, ?int $limit, int $offset): never {
    // Count independently so an offset beyond the last page still reports the total.
    if ($limit !== null) {
        $total = sql($db,"SELECT COUNT(*) FROM ($query) AS matching",$params)->fetchColumn();
        header('X-Total-Count: '.(int)$total);
    }
    $page = $limit === null ? '' : " LIMIT $limit OFFSET $offset";
    $cursor = sql($db,"$query ORDER BY $order$page",$params);
    $records = [];
    while ($row = $cursor->fetch(PDO::FETCH_ASSOC)) $records[] = cfHospitalView($row);
    answer(200,$records);
}

function cfHospitalSearch(PDO $db, array $parts): never {
    $kind = $parts[0] ?? '';
    $params = [];
    $term = static fn(string $s): string => cfHospitalText($s,160,false,'Enter a search term of 1–160 characters.');
    if ($kind === 'city_state' && count($parts) === 3) {
        $where = 'city=? AND state=?';
        $params = [$term($parts[1]),strtoupper($term($parts[2]))];
    } elseif ($kind === 'emergency' && count($parts) === 2) {
        if (!in_array($parts[1],['true','false'],true)) problem(400,'Use true or false for emergency services.');
        $where = 'emergency_services=?';
        $params = [(int)($parts[1] === 'true')];
    } elseif (count($parts) === 2 && isset(CF_HOSPITAL_SEARCH[$kind])) {
        $column = CF_HOSPITAL_SEARCH[$kind];
        $value = $term($parts[1]);
        // LOCATE treats %, _, backslashes and regex punctuation literally.
        $where = in_array($kind,['type','name'],true) ? "LOCATE(LOWER(?),LOWER($column))>0" : "$column=?";
        $params = [in_array($kind,['id','state'],true) ? strtoupper($value) : $value];
    } else {
        problem(404,'Unknown hospital search.');
    }
    $limit = null;
    $offset = 0;
    if (isset($_GET['limit']) || isset($_GET['offset'])) {
        $count = $_GET['limit'] ?? '25';
        $start = $_GET['offset'] ?? '0';
        if (!is_string($count) || !preg_match('/^[0-9]{1,3}$/D',$count) || (int)$count < 1 || (int)$count > 100 ||
            !is_string($start) || !preg_match('/^[0-9]{1,7}$/D',$start)) problem(400,'Invalid page range.');
        $limit = (int)$count;
        $offset = (int)$start;
    }
    cfHospitalList($db,"SELECT * FROM cf_hospitals WHERE deleted=0 AND $where",$params,
        'hospital_name,provider_id',$limit,$offset);
}

function cfHospitalNearby(PDO $db, array $body): never {
    $body += ['radius'=>25,'limit'=>25,'offset'=>0];
    $radius = $body['radius'];
    $limit = $body['limit'];
    $offset = $body['offset'];
    if (!cfHospitalNumber($radius) || $radius < 1 || $radius > 250)
        problem(400,'Choose a radius between 1 and 250 miles.');
    if (!cfHospitalNumber($limit) || $limit < 1 || $limit > 100 || (int)$limit != $limit ||
        !cfHospitalNumber($offset) || $offset < 0 || $offset > 100000 || (int)$offset != $offset)
        problem(400,'Invalid page range.');
    if (array_key_exists('zip',$body)) {
        if (!is_string($body['zip']) || !preg_match('/^[0-9]{5}$/D',$body['zip']) ||
            array_key_exists('latitude',$body) || array_key_exists('longitude',$body))
            problem(400,'Enter a five-digit ZIP code.');
        $origin = cfHospitalZip($db,$body['zip']);
        if (!$origin) problem(400,'This ZIP has no Census map point. Try a nearby residential ZIP, use your location, or search by city.');
        [$lat,$lon] = $origin;
    } else {
        $lat = $body['latitude'] ?? null;
        $lon = $body['longitude'] ?? null;
        if (!cfHospitalNumber($lat) || abs($lat)>90 || !cfHospitalNumber($lon) || abs($lon)>180)
            problem(400,'Provide a valid search location.');
    }

    // Use the original spherical lookup's radius and meters-to-miles conversion.
    // A latitude index narrows the candidates without clipping across the dateline.
    $range = rad2deg($radius * 1609.344 / 6378100.0) + 1e-8;
    $query = 'SELECT * FROM (
        SELECT h.*, (2 * 6378100.0 / 1609.344) * ASIN(SQRT(LEAST(1.0,GREATEST(0.0,
            POW(SIN(RADIANS(h.latitude - ?) / 2),2) +
            COS(RADIANS(?)) * COS(RADIANS(h.latitude)) * POW(SIN(RADIANS(h.longitude - ?) / 2),2)
        )))) AS distance_miles
        FROM cf_hospitals h
        WHERE h.deleted=0 AND h.latitude BETWEEN ? AND ? AND h.longitude IS NOT NULL
    ) AS ranked WHERE distance_miles<=?';
    cfHospitalList($db,$query,[$lat,$lat,$lon,$lat-$range,$lat+$range,$radius],
        'distance_miles,provider_id',(int)$limit,(int)$offset);
}

function cfHospitalChanges(PDO $db, array $body, array $original): array {
    $fields = [];
    foreach (CF_HOSPITAL_FIELDS as $key) {
        $optional = in_array($key,['address','county_name','phone_number','hospital_ownership'],true);
        $fields[$key] = cfHospitalText($body[$key]??null,250,$optional,'Check the field '.$key.'.');
    }
    $fields['state'] = strtoupper($fields['state']);
    $fields['phone_number'] = str_replace(['(',')',' ','.','-'],'',$fields['phone_number']);
    if (!preg_match('/^[A-Z]{2}$/D',$fields['state']) || !preg_match('/^[0-9]{5}(-[0-9]{4})?$/D',$fields['zip_code']) ||
        ($fields['phone_number'] !== '' && !preg_match('/^[0-9]{10}$/D',$fields['phone_number'])))
        problem(400,'Check the state abbreviation, ZIP code and phone number.');
    if (!array_key_exists('emergency_services',$body) ||
        !in_array($body['emergency_services'],[true,false,null],true)) problem(400,'Choose an emergency services status.');
    $fields['emergency_services'] = $body['emergency_services'] === null ? null : (int)$body['emergency_services'];

    if (isset($body['location']) && !is_array($body['location'])) problem(400,'Provide a location object.');
    $changedPoint = false;
    foreach (['latitude'=>90,'longitude'=>180] as $key=>$bound) {
        $n = $body['location'][$key] ?? null;
        if ($n !== null && (!cfHospitalNumber($n) || abs($n)>$bound)) problem(400,'Invalid '.$key.'.');
        $fields[$key] = $n === null ? null : (float)$n;
        $old = $original[$key] === null ? null : (float)$original[$key];
        if ($fields[$key] !== $old) $changedPoint = true;
    }
    if (($fields['latitude'] === null) !== ($fields['longitude'] === null))
        problem(400,'Enter both coordinates or leave both blank.');
    $moved = false;
    foreach (['address','city','state','zip_code'] as $key) {
        if ($fields[$key] !== $original[$key]) $moved = true;
    }
    if ($moved && !$changedPoint) {
        $point = cfHospitalZip($db,$fields['zip_code']);
        [$fields['latitude'],$fields['longitude']] = $point ?? [null,null];
        $fields['location_source'] = $point ? 'zip' : null;
    } else {
        $fields['location_source'] = $fields['latitude'] === null ? null : ($changedPoint ? 'local' : $original['location_source']);
    }
    return $fields;
}

function cfHospitalWrite(PDO $db, string $method, string $id, array $body): never {
    requireAdmin($db);
    $revision = $body['revision'] ?? null;
    if (!cfHospitalNumber($revision) || $revision < 1 || $revision > 9007199254740991 || (int)$revision != $revision)
        problem(400,'Include the revision you opened.');
    $id = strtoupper($id);
    $where = 'provider_id=? AND deleted=0';
    $original = sql($db,"SELECT * FROM cf_hospitals WHERE $where",[$id])->fetch(PDO::FETCH_ASSOC);
    if (!$original) problem(404,'Hospital no longer listed.');
    $changes = $method === 'DELETE' ? ['deleted'=>1] : cfHospitalChanges($db,$body,$original);
    // The column list comes exclusively from the server's editable field set.
    // The atomic revision predicate prevents slow editors overwriting later edits.
    $set = implode(',',array_map(static fn(string $name): string => "$name=?",array_keys($changes)));
    $saved = sql($db,"UPDATE cf_hospitals SET $set,edited=1,revision=revision+1 WHERE $where AND revision=?",
        [...array_values($changes),$id,(int)$revision]);
    if (!$saved->rowCount()) {
        if (!sql($db,"SELECT 1 FROM cf_hospitals WHERE $where",[$id])->fetchColumn())
            problem(404,'Hospital no longer listed.');
        problem(409,'This entry changed. Reopen it before saving.');
    }
    if ($method === 'DELETE') answer(204,null);
    answer(200,cfHospitalView(array_replace($original,$changes,['edited'=>1,'revision'=>(int)$revision+1])));
}

function hospitalRoutes(PDO $db, string $method, array $parts, array $body): never {
    if ($method === 'POST' && $parts === ['nearby']) cfHospitalNearby($db,$body);
    if ($method === 'GET' || $method === 'HEAD') cfHospitalSearch($db,$parts);
    if (count($parts) === 2 && $parts[0] === 'id') {
        if ($method !== 'PUT' && $method !== 'DELETE') problem(405,'Use PUT or DELETE.');
        cfHospitalWrite($db,$method,$parts[1],$body);
    }
    problem(404,'Unknown hospital route.');
}
