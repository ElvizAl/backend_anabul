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
    topK: 5,
  },
} as const