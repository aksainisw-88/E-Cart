const mongoose = require("mongoose");

const ensureSalesLedgerCollections = async (connection) => {
  if (!connection?.db) return;

  const models = ["SalesTrn", "SalesDtl"].map((name) => {
    const baseModel = mongoose.model(name);
    return connection.models[name]
      || connection.model(name, baseModel.schema, baseModel.collection.collectionName);
  });
  const collectionNames = models.map((model) => model.collection.collectionName);
  const existingCollections = await connection.db
    .listCollections({ name: { $in: collectionNames } }, { nameOnly: true })
    .toArray();
  const existingNames = new Set(existingCollections.map(({ name }) => name));

  for (const model of models) {
    const collectionName = model.collection.collectionName;
    if (!existingNames.has(collectionName)) {
      try {
        await connection.db.createCollection(collectionName);
      } catch (error) {
        if (error.code !== 48 && error.codeName !== "NamespaceExists") throw error;
      }
    }
    await model.createIndexes();
  }
};

module.exports = { ensureSalesLedgerCollections };
