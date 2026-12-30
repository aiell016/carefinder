// Synthetic credentials for a local, ephemeral test database only.
import {readFileSync, writeFileSync} from 'node:fs'
import {gzipSync, gunzipSync} from 'node:zlib'
import {randomBytes, scryptSync} from 'node:crypto'
const data='server/data/'
const source=JSON.parse(readFileSync(data+'source.json'))
const hospitals=JSON.parse(gunzipSync(readFileSync(data+'hospitals.json.gz'))).map((h,i)=>({
  ...h,_id:(i+1).toString(16).padStart(24,'0'),revision:h.cms_listed?2:1,deleted:false,edited:false,
  source_hash:source.directory_sha256,source_date:source.modified
}))
const salt=randomBytes(16).toString('hex')
const users=[{_id:randomBytes(12).toString('hex'),firstName:'Test',lastName:'Admin',email:'admin@example.test',admin:true,
  salt,hash:scryptSync('CareFinder.Fixture.2026',salt,64).toString('hex')}]
const fields={format:1,source,hospitals,users,counts:{hospitals:hospitals.length,users:users.length}}
writeFileSync(process.argv[2],gzipSync(JSON.stringify(fields)),{flag:'wx',mode:0o600})
