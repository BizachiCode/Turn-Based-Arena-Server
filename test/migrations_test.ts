// Rules every migration must follow to run on MySQL and MariaDB.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const MIGRATIONS = path.resolve(__dirname, "../drizzle");
/** Longest identifier (table, column, index, constraint) MySQL accepts. */
const MAX_IDENTIFIER = 64;

describe("migrations", () => {
  const files = fs.readdirSync(MIGRATIONS).filter((file) => file.endsWith(".sql"));

  it("use identifiers MySQL accepts (name long foreign keys in the schema)", () => {
    const tooLong = files.flatMap((file) => [...fs.readFileSync(path.join(MIGRATIONS, file), "utf8").matchAll(/`([^`]+)`/g)]
      .map((match) => match[1])
      .filter((name) => name.length > MAX_IDENTIFIER)
      .map((name) => `${file}: ${name} (${name.length})`));
    assert.deepEqual([...new Set(tooLong)], []);
  });

  it("are all listed in the journal, in order", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS, "meta/_journal.json"), "utf8"));
    assert.deepEqual(journal.entries.map((entry: { tag: string }) => `${entry.tag}.sql`), files.sort());
  });
});
