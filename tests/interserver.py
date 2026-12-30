"""Exercise a disposable, seeded Care Finder MariaDB instance through PHP's local test server."""
import http.client
import json
import os
import re
import secrets
from contextlib import closing
from pathlib import Path


FACILITY = '/api/hospitals/id/010001'
ACCOUNTS = '/api/users/admin/accounts'


def request(path, method='GET', data=None, expected=200, *, token=None, cookie=None):
    # Bind to loopback only. Do not follow redirects, use proxies or log request bodies.
    headers = {'Accept': 'application/json'}
    if token:
        headers['x-access-token'] = token
    if cookie:
        headers['Cookie'] = cookie
    if data is not None:
        headers['Content-Type'] = 'application/json'
    with closing(http.client.HTTPConnection('127.0.0.1', 8081, timeout=8)) as conn:
        conn.request(method, path, None if data is None else json.dumps(data), headers)
        response = conn.getresponse()
        raw = response.read()
        assert response.status == expected, (method, path, 'expected', expected, 'got', response.status)
        if expected == 204:
            assert raw == b'', path
            return None, response.headers
        assert response.headers.get_content_type() == 'application/json', path
        body = json.loads(raw)
        if expected >= 400:
            assert body.get('error'), (path, 'missing error message')
        return body, response.headers


def api(*args, **kwargs):
    return request(*args, **kwargs)[0]


def directory():
    assert api('/api/health')['status'] == 'ok'
    assert api('/api/source')['records'] == 6213
    record, = api(FACILITY)
    assert record['provider_id'] == '010001' and record['revision'] >= 1
    assert not {'deleted', 'source_hash', 'geo'}.intersection(record)
    assert api('/hospitals/id/01014f')[0]['provider_id'] == '01014F'
    for search in ('city/Kenosha', 'county/Kenosha', 'city_state/Kenosha/WI', 'state/wi',
                   'type/acute', 'name/Froedtert', 'emergency/true', 'zip/' + record['zip_code']):
        rows, headers = request('/hospitals/' + search + '?limit=1')
        assert len(rows) == 1 and int(headers['X-Total-Count']) > 0, search
    assert api('/api/hospitals/name/.*') == []
    api('/api/hospitals/emergency/unknown', expected=400)
    nearby = '/api/hospitals/nearby'
    border, counts = request(nearby, 'POST', {'zip': '53140', 'radius': 25, 'limit': 100})
    assert len(border) == int(counts['X-Total-Count']) == 13
    assert sum(row['state'] == 'IL' for row in border) == 6
    assert sum(row['state'] == 'WI' for row in border) == 7
    query = {'zip': '02115', 'radius': 25, 'limit': 2}
    rows, headers = request(nearby, 'POST', query)
    assert len(rows) == 2 and int(headers['X-Total-Count']) > 2
    assert 0 <= rows[0]['distance_miles'] <= rows[1]['distance_miles'] <= 25
    assert all(row['state'] == 'MA' for row in rows)
    other = api(nearby, 'POST', {**query, 'offset': 2})
    assert other and {row['provider_id'] for row in rows}.isdisjoint(row['provider_id'] for row in other)
    point = {'latitude': 42.52, 'longitude': -87.83, 'radius': 30, 'limit': 100}
    assert {'WI', 'IL'} <= {row['state'] for row in api('/hospitals/nearby', 'POST', point)}
    for bad in ({'zip': '00000'}, {**point, 'zip': '02115'}, {**query, 'radius': 0}):
        api(nearby, 'POST', bad, 400)
    return record


def reader_session(reader, outbox):
    pending, headers = request('/api/users/register', 'POST', {**reader, 'admin': True}, 201)
    assert pending['verificationRequired'] is True and 'token' not in pending and 'Set-Cookie' not in headers
    api('/api/users/register', 'POST', reader, 409)
    api('/api/users/login', 'POST', reader, 403)
    api('/api/users/resend-verification', 'POST', reader, 429)
    links = re.findall(r'\b[a-f0-9]{64}\b', outbox.read_text())
    assert len(links) == 1, 'Expected one verification message in the isolated outbox'
    api('/api/users/verify-email', 'POST', {'token': links[0]})
    api('/api/users/verify-email', 'POST', {'token': links[0]}, 400)
    user, headers = request('/users/login', 'POST', reader)
    assert user['auth'] is True and user['admin'] is False
    cookie = headers['Set-Cookie']
    assert 'httponly' in cookie.lower() and 'samesite=strict' in cookie.lower()
    assert api('/api/users/me', cookie=cookie.split(';')[0])['email'] == reader['email']
    return user['token']


def permissions(record, reader, admin):
    for token, denied in ((None, 401), (reader, 403)):
        api(ACCOUNTS, expected=denied, token=token)
        for method in ('PUT', 'DELETE'):
            api(FACILITY, method, record, denied, token=token)
    assert api(FACILITY) == [record]
    updated = api(FACILITY, 'PUT', {**record, 'phone_number': '(555) 555-0199'}, token=admin)
    assert updated['phone_number'] == '5555550199' and updated['revision'] == record['revision'] + 1
    api(FACILITY, 'PUT', record, 409, token=admin)
    api(FACILITY, 'DELETE', {'revision': record['revision']}, 409, token=admin)
    assert api(FACILITY)[0]['phone_number'] == updated['phone_number']
    api(FACILITY, 'DELETE', {'revision': updated['revision']}, 204, token=admin)
    assert api(FACILITY) == []
    api(FACILITY, 'PUT', updated, 404, token=admin)


def manage_users(reader, token, admin):
    query = ACCOUNTS + '?q=reader%40example.test'
    result = api(query, token=admin)
    assert result['total'] == 1
    account, = result['users']
    assert account['email'] == reader['email'] and account['disabled'] is False
    assert set(account) <= {'id', 'email', 'firstName', 'lastName', 'admin', 'disabled',
                            'createdAt', 'lastLoginAt', 'emailVerifiedAt'}
    path = ACCOUNTS + '/' + str(account['id'])
    api(path, 'PATCH', {'disabled': True}, 403, token=token)
    assert api(path, 'PATCH', {'disabled': True}, token=admin)['disabled'] is True
    api('/api/users/me', expected=401, token=token)
    api('/users/login', 'POST', reader, 401)
    assert api(path, 'PATCH', {'disabled': False}, token=admin)['disabled'] is False
    api('/users/me', expected=401, token=token)
    fresh = api('/users/login', 'POST', reader)['token']
    api(path, 'DELETE', {'confirmEmail': 'wrong@example.test'}, 404, token=admin)
    assert api('/users/me', token=fresh)['email'] == reader['email']
    api(path, 'DELETE', {'confirmEmail': reader['email']}, 204, token=admin)
    api('/users/me', expected=401, token=fresh)
    assert api(query, token=admin)['total'] == 0
    owner, = api(ACCOUNTS + '?q=admin%40example.test', token=admin)['users']
    api(ACCOUNTS + '/' + str(owner['id']), 'PATCH', {'disabled': True}, 404, token=admin)


def main():
    outbox = Path(os.environ['CAREFINDER_TEST_OUTBOX'])
    record = directory()
    api('/users/me', expected=401)
    # Synthetic Node scrypt fixture imported by the CI bootstrap.
    fixture = {'email': 'admin@example.test', 'password': 'CareFinder.Fixture.2026'}
    admin = api('/api/users/login', 'POST', fixture)
    assert admin['auth'] is True and admin['admin'] is True
    reader = {'email': 'reader@example.test', 'password': secrets.token_urlsafe(20),
              'firstName': 'Test', 'lastName': 'Reader'}
    token = reader_session(reader, outbox)
    permissions(record, token, admin['token'])
    manage_users(reader, token, admin['token'])
    api('/api/users/logout', 'POST', {}, 204, token=admin['token'])
    api('/api/users/me', expected=401, token=admin['token'])
    print('Verified directory, proximity search, legacy login, email confirmation, roles, stale edits, deletion and revocation.')


if __name__ == '__main__':
    main()
