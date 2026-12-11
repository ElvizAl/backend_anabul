export const ragConfig = {
  embedding: {
    model: 'text-embedding-3-small',
    dimensions: 1536,
  },

  collection: {
    name: 'cat_diseases',
    metric: 'cosine',
  },

  retrieval: {
    initialTopK: 10,
    refinedTopK: 5,
    maxTopK: 10,
  },

} as const