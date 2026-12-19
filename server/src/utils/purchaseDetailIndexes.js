const ensurePurchaseDetailIndexes = async (connection) => {
  if (!connection?.db) return;

  const collection = connection.db.collection("Purchase_Dtl");
  let indexes;
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code === 26 || error.codeName === "NamespaceNotFound") return;
    throw error;
  }

  const legacyIndex = indexes.find((index) => (
    index.unique
    && !index.sparse
    && Object.keys(index.key).length === 1
    && index.key.purchase === 1
  ));
  if (legacyIndex) await collection.dropIndex(legacyIndex.name);
};

module.exports = { ensurePurchaseDetailIndexes };
