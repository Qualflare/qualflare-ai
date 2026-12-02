// Portable RPC definition shared by the server and TUI parts (plain JSON Schema, no host import).
export const QualflareRpc = {
  id: 'qualflare',
  methods: {
    reminder: {
      input: {
        type: 'object',
        properties: { sessionID: { type: 'string' } },
        required: ['sessionID'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: { message: { type: 'string' } },
        required: ['message'],
        additionalProperties: false,
      },
    },
  },
  events: {},
};

export default QualflareRpc;
