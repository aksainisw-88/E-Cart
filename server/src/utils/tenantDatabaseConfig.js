const crypto = require("crypto");
const { parseAtlasUri } = require("./atlasUri");

const encodeCredential = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (character) => (
  `%${character.charCodeAt(0).toString(16).toUpperCase()}`
));

const buildTenantAtlasUri = ({ server, username, password, databaseName }) => {
  const host = server
    .trim()
    .replace(/^mongodb(?:\+srv)?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) {
    throw new Error("Enter the MongoDB Atlas server host, such as cluster0.example.mongodb.net.");
  }
  const uri = `mongodb+srv://${encodeCredential(username)}:${encodeCredential(password)}@${host}/${encodeURIComponent(databaseName)}?retryWrites=true&w=majority&authSource=admin`;
  parseAtlasUri(uri);
  return uri;
};

const encryptTenantUri = (uri, secret, databaseName) => {
  const key = crypto.createHash("sha256").update(`tenant-database:${secret}`).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encryptedUri = Buffer.concat([cipher.update(uri, "utf8"), cipher.final()]);
  return {
    encryptedUri: encryptedUri.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    databaseName,
  };
};

module.exports = { buildTenantAtlasUri, encryptTenantUri };
