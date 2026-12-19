const assert = require("node:assert/strict");
const test = require("node:test");
const { buildTenantAtlasUri } = require("./tenantDatabaseConfig");
const { parseAtlasUri } = require("./atlasUri");

test("Atlas setup URI authenticates against admin and preserves the selected database", () => {
  const uri = buildTenantAtlasUri({
    server: "cluster0.example.mongodb.net",
    username: "db user",
    password: "p@ss/word",
    databaseName: "Daily_Dawa",
  });

  assert.equal(parseAtlasUri(uri), "Daily_Dawa");
  assert.match(uri, /authSource=admin/);
  assert.match(uri, /Daily_Dawa/);
  assert.match(uri, /db%20user:p%40ss%2Fword/);
});

test("Atlas setup rejects database names containing spaces with a clear message", () => {
  assert.throws(
    () => buildTenantAtlasUri({
      server: "cluster0.example.mongodb.net",
      username: "dbuser",
      password: "password",
      databaseName: "Daily Dawa",
    }),
    /Spaces are not supported in database names/,
  );
});
