
require('dotenv').config();

const WebSocket = require('ws');
const http = require('http');
const jwt = require('jsonwebtoken');
const path = require('path');
const pool = require('./db');

// Load y-websocket utilities.
const packageJsonPath = require.resolve(
  'y-websocket/package.json'
);

const yWebSocketUtilsPath = path.join(
  path.dirname(packageJsonPath),
  'bin',
  'utils.js'
);

const {
  setupWSConnection,
  getYDoc
} = require(yWebSocketUtilsPath);

const PORT = 1234;
const HOST = 'localhost';

async function startServer() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is missing from .env');
  }

  const wss = new WebSocket.Server({
    noServer: true
  });

  const server = http.createServer((request, response) => {
    response.writeHead(200, {
      'Content-Type': 'text/plain'
    });

    response.end(
      'Secure CollabSpace WebSocket server is running'
    );
  });

  server.on('upgrade', async (request, socket, head) => {
    let statusCode = 401;

    try {
      const requestUrl = new URL(
        request.url,
        'http://localhost'
      );

      const documentRoom = decodeURIComponent(
        requestUrl.pathname.slice(1)
      );

      const roomMatch = documentRoom.match(
        /^collabspace-document-(\d+)$/
      );

      const token = requestUrl.searchParams.get('token');

      if (!roomMatch || !token) {
        throw new Error('Missing document ID or token');
      }

      const documentId = Number(roomMatch[1]);

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET
      );

      // Database errors should return a server error.
      statusCode = 500;

      // Allow only the document owner or a shared editor.
      const result = await pool.query(
        `SELECT d.id
         FROM documents d
         LEFT JOIN document_shares ds
           ON ds.document_id = d.id
           AND ds.user_id = $2
         WHERE d.id = $1
           AND (
             d.owner_id = $2
             OR ds.permission = 'editor'
           )`,
        [documentId, decoded.userId]
      );

      if (result.rows.length === 0) {
        statusCode = 403;

        throw new Error(
          'Access denied: document owner or editor permission required'
        );
      }

      // Authorized owner/editor connection.
      getYDoc(documentRoom);

      wss.handleUpgrade(
        request,
        socket,
        head,
        (ws) => {
          setupWSConnection(ws, request, {
            docName: documentRoom
          });

          console.log(
            `Authorized editor connection: document ${documentId}, user ${decoded.userId}`
          );
        }
      );

    } catch (error) {
      console.error('WebSocket error:', error.message);

      if (!socket.destroyed) {
        const message = statusCode === 401
          ? 'Unauthorized'
          : statusCode === 403
            ? 'Forbidden'
            : 'Internal Server Error';

        socket.write(
          `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\n\r\n`
        );

        socket.destroy();
      }
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `Secure WebSocket server running at ws://${HOST}:${PORT}`
    );
  });
}

startServer().catch((error) => {
  console.error('WebSocket server failed:', error);
  process.exit(1);
});
