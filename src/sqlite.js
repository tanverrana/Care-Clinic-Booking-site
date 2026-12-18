// Picks the SQLite driver:
//  - Node 22.13+  -> built-in node:sqlite (nothing to install)
//  - older Node (e.g. Node 20 on macOS 12) -> better-sqlite3 (installed by "npm install")
let Database;
try {
  Database = require('node:sqlite').DatabaseSync;
} catch {
  try { Database = require('better-sqlite3'); }
  catch {
    console.error('\nNo SQLite driver found.\n - Use Node 22.13+ (built in), or\n - run "npm install" in this folder (Node 18/20) to install better-sqlite3.\n');
    process.exit(1);
  }
}
module.exports = Database;
