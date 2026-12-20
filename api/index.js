import { createApp } from '../src/server.js';

const { handleRequest } = createApp();

export default async function handler(req, res) {
  return handleRequest(req, res);
}
