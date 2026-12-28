
const express = require('express');
const cors = require('cors');
const pool = require('./db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// ---------------- DATABASE TABLE SETUP ----------------

async function initializeDatabase() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS documents (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL DEFAULT 'Untitled Document',
        content TEXT DEFAULT '',
        owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS document_versions (
        id SERIAL PRIMARY KEY,
        document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        title VARCHAR(255),
        content TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS document_shares (
        id SERIAL PRIMARY KEY,
        document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        permission VARCHAR(20) NOT NULL
          CHECK (permission IN ('viewer', 'editor')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(document_id, user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_documents_owner
      ON documents(owner_id);

      CREATE INDEX IF NOT EXISTS idx_versions_document
      ON document_versions(document_id);

      CREATE INDEX IF NOT EXISTS idx_shares_user
      ON document_shares(user_id);
    `);

    console.log('Database tables initialized successfully!');
  } catch (error) {
    console.error('Database initialization failed:', error);
    throw error;
  }
}

// ---------------- AUTHENTICATION ----------------

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      error: 'Access denied. Please log in.'
    });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({
        error: 'Invalid or expired token.'
      });
    }

    req.user = user;
    next();
  });
}

// ---------------- DOCUMENT PERMISSIONS ----------------

async function getDocumentAccess(documentId, userId) {
  const result = await pool.query(
    `SELECT d.*,
       CASE
         WHEN d.owner_id = $2 THEN 'owner'
         ELSE ds.permission
       END AS permission
     FROM documents d
     LEFT JOIN document_shares ds
       ON ds.document_id = d.id
       AND ds.user_id = $2
     WHERE d.id = $1
       AND (d.owner_id = $2 OR ds.user_id = $2)`,
    [documentId, userId]
  );

  return result.rows[0] || null;
}

async function requireDocumentAccess(req, res, next) {
  try {
    const document = await getDocumentAccess(
      req.params.id,
      req.user.userId
    );

    if (!document) {
      return res.status(404).json({
        error: 'Document not found or access denied'
      });
    }

    req.document = document;
    next();
  } catch (error) {
    console.error(error.message);
    res.status(500).json({
      error: 'Failed to check document access'
    });
  }
}

function requireEditor(req, res, next) {
  if (
    req.document.permission !== 'owner' &&
    req.document.permission !== 'editor'
  ) {
    return res.status(403).json({
      error: 'You only have viewing permission'
    });
  }

  next();
}

function requireOwner(req, res, next) {
  if (req.document.permission !== 'owner') {
    return res.status(403).json({
      error: 'Only the document owner can perform this action'
    });
  }

  next();
}

// ---------------- GENERAL ROUTES ----------------

app.get('/', (req, res) => {
  res.send('CollabSpace Backend is Running!');
});

app.get('/db-test', async (req, res) => {
  try {
    await pool.query('SELECT NOW()');
    res.send('Backend connected to PostgreSQL successfully!');
  } catch (error) {
    console.error(error.message);
    res.status(500).send('Database connection failed!');
  }
});

// ---------------- CREATE DOCUMENT ----------------

app.post('/documents', authenticateToken, async (req, res) => {
  try {
    const { title, content } = req.body;

    const result = await pool.query(
      `INSERT INTO documents (title, content, owner_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [
        title || 'Untitled Document',
        content || '',
        req.user.userId
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error(error.message);
    res.status(500).json({
      error: 'Failed to create document'
    });
  }
});

// ---------------- LIST DOCUMENTS ----------------

app.get('/documents', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT d.*,
         CASE
           WHEN d.owner_id = $1 THEN 'owner'
           ELSE ds.permission
         END AS permission
       FROM documents d
       LEFT JOIN document_shares ds
         ON ds.document_id = d.id
         AND ds.user_id = $1
       WHERE d.owner_id = $1 OR ds.user_id = $1
       ORDER BY d.id DESC`,
      [req.user.userId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error(error.message);
    res.status(500).json({
      error: 'Failed to fetch documents'
    });
  }
});

// ---------------- GET ONE DOCUMENT ----------------

app.get(
  '/documents/:id',
  authenticateToken,
  requireDocumentAccess,
  (req, res) => {
    res.json(req.document);
  }
);

// ---------------- UPDATE DOCUMENT ----------------

app.put(
  '/documents/:id',
  authenticateToken,
  requireDocumentAccess,
  requireEditor,
  async (req, res) => {
    try {
      const { title, content } = req.body;
      const document = req.document;

      await pool.query(
        `INSERT INTO document_versions
         (document_id, title, content)
         VALUES ($1, $2, $3)`,
        [document.id, document.title, document.content]
      );

      const result = await pool.query(
        `UPDATE documents
         SET title = $1,
             content = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING *`,
        [
          title ?? document.title,
          content ?? document.content,
          document.id
        ]
      );

      res.json(result.rows[0]);
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to update document'
      });
    }
  }
);

// ---------------- DELETE DOCUMENT ----------------

app.delete(
  '/documents/:id',
  authenticateToken,
  requireDocumentAccess,
  requireOwner,
  async (req, res) => {
    try {
      await pool.query(
        'DELETE FROM documents WHERE id = $1 AND owner_id = $2',
        [req.params.id, req.user.userId]
      );

      res.json({
        message: 'Document deleted successfully!'
      });
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to delete document'
      });
    }
  }
);

// ---------------- SHARE DOCUMENT ----------------

app.post(
  '/documents/:id/share',
  authenticateToken,
  requireDocumentAccess,
  requireOwner,
  async (req, res) => {
    try {
      const { email, permission } = req.body;

      if (!email || !['viewer', 'editor'].includes(permission)) {
        return res.status(400).json({
          error: 'Provide a valid email and permission (viewer or editor)'
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const userResult = await pool.query(
        'SELECT id, username, email FROM users WHERE email = $1',
        [normalizedEmail]
      );

      if (userResult.rows.length === 0) {
        return res.status(404).json({
          error: 'No registered user found with that email'
        });
      }

      const invitedUser = userResult.rows[0];

      if (Number(invitedUser.id) === Number(req.user.userId)) {
        return res.status(400).json({
          error: 'You cannot share a document with yourself'
        });
      }

      const result = await pool.query(
        `INSERT INTO document_shares
         (document_id, user_id, permission)
         VALUES ($1, $2, $3)
         ON CONFLICT (document_id, user_id)
         DO UPDATE SET permission = EXCLUDED.permission
         RETURNING *`,
        [req.params.id, invitedUser.id, permission]
      );

      res.status(200).json({
        message: 'Document shared successfully',
        user: invitedUser,
        share: result.rows[0]
      });
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to share document'
      });
    }
  }
);

// ---------------- LIST SHARED USERS ----------------

app.get(
  '/documents/:id/shares',
  authenticateToken,
  requireDocumentAccess,
  requireOwner,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT ds.id, ds.permission, ds.created_at,
                u.id AS user_id, u.username, u.email
         FROM document_shares ds
         JOIN users u ON u.id = ds.user_id
         WHERE ds.document_id = $1
         ORDER BY ds.created_at DESC`,
        [req.params.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to fetch shared users'
      });
    }
  }
);

// ---------------- REVOKE SHARING ----------------

app.delete(
  '/documents/:id/shares/:userId',
  authenticateToken,
  requireDocumentAccess,
  requireOwner,
  async (req, res) => {
    try {
      const result = await pool.query(
        `DELETE FROM document_shares
         WHERE document_id = $1 AND user_id = $2
         RETURNING *`,
        [req.params.id, req.params.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: 'Sharing permission not found'
        });
      }

      res.json({
        message: 'Document access revoked successfully'
      });
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to revoke access'
      });
    }
  }
);

// ---------------- VERSION HISTORY ----------------

app.get(
  '/documents/:id/versions',
  authenticateToken,
  requireDocumentAccess,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT *
         FROM document_versions
         WHERE document_id = $1
         ORDER BY created_at DESC`,
        [req.params.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to fetch document versions'
      });
    }
  }
);

// ---------------- RESTORE VERSION ----------------

app.post(
  '/documents/:id/restore/:versionId',
  authenticateToken,
  requireDocumentAccess,
  requireEditor,
  async (req, res) => {
    try {
      const document = req.document;

      const version = await pool.query(
        `SELECT *
         FROM document_versions
         WHERE id = $1 AND document_id = $2`,
        [req.params.versionId, req.params.id]
      );

      if (version.rows.length === 0) {
        return res.status(404).json({
          error: 'Version not found'
        });
      }

      await pool.query(
        `INSERT INTO document_versions
         (document_id, title, content)
         VALUES ($1, $2, $3)`,
        [document.id, document.title, document.content]
      );

      const restored = await pool.query(
        `UPDATE documents
         SET title = $1,
             content = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING *`,
        [
          version.rows[0].title,
          version.rows[0].content,
          document.id
        ]
      );

      res.json(restored.rows[0]);
    } catch (error) {
      console.error(error.message);
      res.status(500).json({
        error: 'Failed to restore document version'
      });
    }
  }
);

// ---------------- USER REGISTRATION ----------------

app.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({
        error: 'Username, email and password are required'
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: 'Password must be at least 8 characters long'
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (existingUser.rows.length > 0) {
      return res.status(409).json({
        error: 'Email is already registered'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [username.trim(), normalizedEmail, passwordHash]
    );

    const user = result.rows[0];

    const token = jwt.sign(
      { userId: user.id },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.status(201).json({
      message: 'Registration successful',
      user,
      token
    });
  } catch (error) {
    console.error('Registration error:', error.message);
    res.status(500).json({
      error: 'Registration failed'
    });
  }
});

// ---------------- USER LOGIN ----------------

app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        error: 'Email and password are required'
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        error: 'Invalid email or password'
      });
    }

    const user = result.rows[0];

    const passwordMatch = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatch) {
      return res.status(401).json({
        error: 'Invalid email or password'
      });
    }

    const token = jwt.sign(
      { userId: user.id },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        username: user.username,
        email: user.email
      },
      token
    });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({
      error: 'Login failed'
    });
  }
});

// ---------------- START SERVER ----------------

async function startServer() {
  try {
    await initializeDatabase();

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`CollabSpace server running on port ${PORT}`);
    });
  } catch (error) {
    console.error('Server startup failed:', error.message);
    process.exit(1);
  }
}

startServer();
