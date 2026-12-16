import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase, migrationFiles} from './helpers/database.js';

test('migrations apply in one deterministic order',()=>{
  const files=migrationFiles();
  assert.ok(files.length>=6);
  const prefixes=files.map(name=>name.split('_')[0]);
  const duplicated=[...new Set(prefixes.filter((prefix,index)=>prefixes.indexOf(prefix)!==index))];
  // 0003 is a recorded legacy duplication: both files are already applied in
  // production, so they must not be renamed. No new duplicate may be added.
  assert.deepEqual(duplicated,['0003']);
  assert.equal(files.filter(name=>name.startsWith('0003_')).length,2);

  const {sqlite}=openDatabase();
  try{
    const tables=sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name);
    for(const table of ['github_connections','oauth_clients','oauth_grants','oauth_refresh_tokens','runner_dispatches','approval_requests','admin_totp_state']){
      assert.ok(tables.includes(table),`missing table ${table}`);
    }
    const columns=sqlite.prepare('PRAGMA table_info(approval_requests)').all().map(row=>row.name);
    for(const column of ['tool_id','arguments_digest','policy_version','client_auth_version','reviewed_at']){
      assert.ok(columns.includes(column),`missing column ${column}`);
    }
  }finally{
    sqlite.close();
  }
});
