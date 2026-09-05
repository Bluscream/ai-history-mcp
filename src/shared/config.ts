import os from 'os';
import dotenv from 'dotenv';

dotenv.config();

export const CONFIG = {
  QDRANT_URL: process.env.QDRANT_URL || 'http://192.168.2.11:6333',
  QDRANT_API_KEY: process.env.QDRANT_API_KEY || undefined,
  COLLECTION_NAME: process.env.COLLECTION_NAME || 'ai_history',
  HOSTNAME: process.env.HOST_NAME || os.hostname(),
  OFFSET_STORE_FILE: process.env.OFFSET_STORE_FILE || os.homedir() + '/.ai-history-ingest-offsets.json',
  VECTOR_SIZE: 1536, // OpenAI text-embedding-3-small or default fallback
};
