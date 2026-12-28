
import { useState, useEffect, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';

import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';

import './App.css';

const API_URL = 'https://collabspace-p3pn.onrender.com';

async function apiRequest(path, token, options = {}) {
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });
}

function AuthScreen({ onAuthSuccess }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const endpoint = mode === 'register' ? '/register' : '/login';
      const body = mode === 'register'
        ? { username, email, password }
        : { email, password };

      const response = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Authentication failed');
      }

      onAuthSuccess(data.user, data.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>📄 CollabSpace</h1>
        <p>
          {mode === 'login'
            ? 'Welcome back! Sign in to continue.'
            : 'Create your CollabSpace account.'}
        </p>

        <form onSubmit={handleSubmit}>
          {mode === 'register' && (
            <input
              type="text"
              placeholder="Username"
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
              maxLength={100}
            />
          )}

          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={e => setEmail(e.target.value)}
            required
          />

          <input
            type="password"
            placeholder="Password (at least 8 characters)"
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
            minLength={8}
          />

          {error && <p className="auth-error">{error}</p>}

          <button type="submit" disabled={loading}>
            {loading
              ? 'Please wait...'
              : mode === 'login'
                ? 'Login'
                : 'Create Account'}
          </button>
        </form>

        <p>
          {mode === 'login'
            ? "Don't have an account?"
            : 'Already have an account?'}
        </p>

        <button
          type="button"
          className="auth-switch"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError('');
          }}
        >
          {mode === 'login' ? 'Register here' : 'Login here'}
        </button>
      </div>
    </div>
  );
}

// Viewers use a normal read-only editor and do not join the editing WebSocket.
function ReadOnlyEditor({ content }) {
  const editor = useEditor({
    editable: false,
    extensions: [StarterKit, Underline],
    content: content || '<p></p>',
  });

  useEffect(() => {
    if (!editor) return;

    editor.setEditable(false);
    editor.commands.setContent(content || '<p></p>');
  }, [editor, content]);

  return (
    <div className="rich-editor">
      <p>
        <strong>Viewer access:</strong> You can read this document but cannot edit it.
      </p>
      <EditorContent editor={editor} className="document-editor" />
    </div>
  );
}

function RichTextEditor({
  content,
  onChange,
  documentId,
  editorRef,
  currentUser,
}) {
  const [collab, setCollab] = useState(null);
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    const ydoc = new Y.Doc();
    const token = localStorage.getItem('collabspace_token');

    const provider = new WebsocketProvider(
      'ws://localhost:1234',
      `collabspace-document-${documentId}`,
      ydoc,
      { params: { token: token || '' } }
    );

    const handleStatus = event => {
      if (event.status === 'connected') {
        setConnectionError('');
      }

      if (event.status === 'disconnected') {
        setConnectionError(
          'Connection to collaboration server was interrupted.'
        );
      }
    };

    provider.on('status', handleStatus);
    setCollab({ ydoc, provider });

    return () => {
      provider.off('status', handleStatus);
      provider.destroy();
      ydoc.destroy();
    };
  }, [documentId]);

  if (!collab) {
    return <p>Connecting to collaboration server...</p>;
  }

  return (
    <>
      {connectionError && (
        <p className="auth-error">{connectionError}</p>
      )}

      <CollaborativeEditor
        content={content}
        onChange={onChange}
        collab={collab}
        editorRef={editorRef}
        currentUser={currentUser}
      />
    </>
  );
}

function CollaborativeEditor({
  content,
  onChange,
  collab,
  editorRef,
  currentUser,
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      Underline,
      Collaboration.configure({
        document: collab.ydoc,
      }),
      CollaborationCaret.configure({
        provider: collab.provider,
        user: {
          name: currentUser?.username || 'User',
          color: '#6366f1',
        },
      }),
    ],
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  });

  useEffect(() => {
    if (!editor) return;

    editorRef.current = editor;

    return () => {
      editorRef.current = null;
    };
  }, [editor, editorRef]);

  useEffect(() => {
    if (!editor) return;

    const initializeContent = isSynced => {
      if (!isSynced) return;

      const fragment = collab.ydoc.getXmlFragment('default');

      if (fragment.length === 0) {
        editor.commands.setContent(content || '<p></p>');
        console.log(
          'Initialized collaboration document from saved database content.'
        );
      } else {
        console.log(
          'Existing collaborative content found. Keeping current content.'
        );
      }
    };

    collab.provider.on('sync', initializeContent);

    if (collab.provider.synced) {
      initializeContent(true);
    }

    return () => {
      collab.provider.off('sync', initializeContent);
    };
  }, [editor, collab, content]);

  return (
    <div className="rich-editor">
      {editor && (
        <div className="toolbar">
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            B
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            I
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            U
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            • List
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            1. List
          </button>
        </div>
      )}

      <EditorContent
        editor={editor}
        className="document-editor"
      />
    </div>
  );
}

function SharePanel({ documentId, token, onClose }) {
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState('editor');
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadShares() {
    setLoading(true);
    setError('');

    try {
      const response = await apiRequest(
        `/documents/${documentId}/shares`,
        token
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Could not load sharing permissions.'
        );
      }

      setShares(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadShares();
  }, [documentId, token]);

  async function handleShare(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');

    try {
      const response = await apiRequest(
        `/documents/${documentId}/share`,
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            permission,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Could not share document.');
      }

      setMessage(
        `Shared with ${data.user?.email || email.trim()}.`
      );

      setEmail('');
      await loadShares();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function revokeShare(userId) {
    if (
      !window.confirm(
        'Remove this person’s access to the document?'
      )
    ) {
      return;
    }

    try {
      const response = await apiRequest(
        `/documents/${documentId}/shares/${userId}`,
        token,
        { method: 'DELETE' }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Could not remove access.');
      }

      setMessage('Access removed.');
      await loadShares();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="version-history">
      <h2>Share Document</h2>

      <button
        type="button"
        className="create-btn"
        onClick={onClose}
      >
        Close Sharing
      </button>

      <form onSubmit={handleShare}>
        <input
          type="email"
          placeholder="Enter registered user's email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          required
        />

        <select
          value={permission}
          onChange={e => setPermission(e.target.value)}
        >
          <option value="editor">
            Editor – can view and edit
          </option>
          <option value="viewer">
            Viewer – can only view
          </option>
        </select>

        <button
          className="create-btn"
          type="submit"
          disabled={saving}
        >
          {saving ? 'Sharing...' : 'Share'}
        </button>
      </form>

      {error && <p className="auth-error">{error}</p>}
      {message && <p>{message}</p>}

      <h3>People with access</h3>

      {loading ? (
        <p>Loading sharing permissions...</p>
      ) : shares.length === 0 ? (
        <p>This document has not been shared with anyone yet.</p>
      ) : (
        shares.map(share => (
          <div className="version-card" key={share.id}>
            <strong>{share.username || share.email}</strong>
            <p>{share.email}</p>
            <p>Permission: {share.permission}</p>

            <button
              type="button"
              className="delete-btn"
              onClick={() => revokeShare(share.user_id)}
            >
              Remove Access
            </button>
          </div>
        ))
      )}
    </div>
  );
}

function App() {
  const [token, setToken] = useState(() =>
    localStorage.getItem('collabspace_token')
  );

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return JSON.parse(
        localStorage.getItem('collabspace_user')
      );
    } catch {
      return null;
    }
  });

  const [documents, setDocuments] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [versions, setVersions] = useState([]);
  const [showVersions, setShowVersions] = useState(false);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [loadingDocument, setLoadingDocument] = useState(false);

  const saveTimeout = useRef(null);
  const editorRef = useRef(null);

  function handleAuthSuccess(user, newToken) {
    localStorage.setItem('collabspace_token', newToken);
    localStorage.setItem('collabspace_user', JSON.stringify(user));

    setToken(newToken);
    setCurrentUser(user);
  }

  function logout() {
    clearTimeout(saveTimeout.current);

    localStorage.removeItem('collabspace_token');
    localStorage.removeItem('collabspace_user');

    setToken(null);
    setCurrentUser(null);
    setDocuments([]);
    setSelectedDoc(null);
    setVersions([]);
    setShowVersions(false);
    setShowSharePanel(false);
  }

  useEffect(() => {
    if (!token) return;

    async function loadDocuments() {
      try {
        const response = await apiRequest('/documents', token);

        if (
          response.status === 401 ||
          response.status === 403
        ) {
          logout();
          return;
        }

        if (!response.ok) {
          throw new Error('Failed to fetch documents');
        }

        setDocuments(await response.json());
      } catch (error) {
        console.error('Error fetching documents:', error);
      }
    }

    loadDocuments();
  }, [token]);

  async function openDocument(documentId) {
    setLoadingDocument(true);
    setShowVersions(false);
    setShowSharePanel(false);

    try {
      const response = await apiRequest(
        `/documents/${documentId}`,
        token
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'You do not have access to this document.'
        );
      }

      setSelectedDoc(data);

      const url = new URL(window.location.href);
      url.searchParams.set('document', documentId);
      window.history.replaceState({}, '', url);
    } catch (error) {
      alert(error.message);
    } finally {
      setLoadingDocument(false);
    }
  }

  useEffect(() => {
    const documentId = new URLSearchParams(
      window.location.search
    ).get('document');

    if (
      !token ||
      !documentId ||
      documents.length === 0 ||
      selectedDoc
    ) {
      return;
    }

    if (
      documents.some(
        doc => String(doc.id) === String(documentId)
      )
    ) {
      openDocument(documentId);
    }
  }, [documents, token, selectedDoc]);

  function closeDocument() {
    clearTimeout(saveTimeout.current);

    setSelectedDoc(null);
    setShowVersions(false);
    setShowSharePanel(false);
    setVersions([]);

    const url = new URL(window.location.href);
    url.searchParams.delete('document');
    window.history.replaceState({}, '', url);
  }

  async function fetchVersions(documentId) {
    try {
      const response = await apiRequest(
        `/documents/${documentId}/versions`,
        token
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Failed to fetch versions'
        );
      }

      setVersions(Array.isArray(data) ? data : []);
      setShowVersions(true);
      setShowSharePanel(false);
    } catch (error) {
      console.error('Error fetching versions:', error);
      alert('Could not load version history.');
    }
  }

  async function restoreVersion(versionId) {
    if (
      !selectedDoc ||
      selectedDoc.permission === 'viewer'
    ) {
      return;
    }

    if (
      !window.confirm(
        'Are you sure you want to restore this version?'
      )
    ) {
      return;
    }

    try {
      const response = await apiRequest(
        `/documents/${selectedDoc.id}/restore/${versionId}`,
        token,
        { method: 'POST' }
      );

      const restoredDocument = await response.json();

      if (!response.ok) {
        throw new Error(
          restoredDocument.error || 'Failed to restore version'
        );
      }

      setSelectedDoc({
        ...restoredDocument,
        permission: selectedDoc.permission,
      });

      setDocuments(docs =>
        docs.map(doc =>
          doc.id === restoredDocument.id
            ? {
                ...doc,
                ...restoredDocument,
                permission: doc.permission,
              }
            : doc
        )
      );

      if (editorRef.current) {
        editorRef.current.commands.setContent(
          restoredDocument.content || '<p></p>'
        );
      }

      await fetchVersions(restoredDocument.id);

      alert('Document version restored successfully!');
    } catch (error) {
      console.error('Restore error:', error);
      alert(
        error.message || 'Could not restore document version.'
      );
    }
  }

  async function createDocument() {
    try {
      const response = await apiRequest(
        '/documents',
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Untitled Document',
            content: '',
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Failed to create document'
        );
      }

      const newDocument = {
        ...data,
        permission: 'owner',
      };

      setDocuments(docs => [...docs, newDocument]);

      await openDocument(newDocument.id);
    } catch (error) {
      console.error('Error creating document:', error);
      alert('Could not create document. Please try again.');
    }
  }

  async function deleteDocument(id) {
    if (
      !window.confirm(
        'Are you sure you want to delete this document?'
      )
    ) {
      return;
    }

    try {
      const response = await apiRequest(
        `/documents/${id}`,
        token,
        { method: 'DELETE' }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.error || 'Failed to delete document'
        );
      }

      setDocuments(docs =>
        docs.filter(doc => doc.id !== id)
      );

      if (selectedDoc?.id === id) {
        closeDocument();
      }
    } catch (error) {
      console.error('Error deleting document:', error);
      alert('Could not delete document. Please try again.');
    }
  }

  function autoSaveDocument(updatedDocument) {
    if (updatedDocument.permission === 'viewer') return;

    clearTimeout(saveTimeout.current);

    saveTimeout.current = setTimeout(async () => {
      try {
        const response = await apiRequest(
          `/documents/${updatedDocument.id}`,
          token,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: updatedDocument.title,
              content: updatedDocument.content,
            }),
          }
        );

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || 'Autosave failed');
        }

        console.log('Document saved automatically!');
      } catch (error) {
        console.error('Autosave error:', error);
      }
    }, 1000);
  }

  function updateContent(value) {
    if (
      !selectedDoc ||
      selectedDoc.permission === 'viewer'
    ) {
      return;
    }

    const updatedDocument = {
      ...selectedDoc,
      content: value,
    };

    setDocuments(docs =>
      docs.map(doc =>
        doc.id === selectedDoc.id
          ? { ...doc, content: value }
          : doc
      )
    );

    setSelectedDoc(updatedDocument);
    autoSaveDocument(updatedDocument);
  }

  function updateTitle(value) {
    if (
      !selectedDoc ||
      selectedDoc.permission === 'viewer'
    ) {
      return;
    }

    const updatedDocument = {
      ...selectedDoc,
      title: value,
    };

    setDocuments(docs =>
      docs.map(doc =>
        doc.id === selectedDoc.id
          ? { ...doc, title: value }
          : doc
      )
    );

    setSelectedDoc(updatedDocument);
    autoSaveDocument(updatedDocument);
  }

  if (!token) {
    return <AuthScreen onAuthSuccess={handleAuthSuccess} />;
  }

  const permission = selectedDoc?.permission || 'owner';
  const canEdit =
    permission === 'owner' || permission === 'editor';
  const isOwner = permission === 'owner';

  return (
    <div className="app">
      <header className="navbar">
        <h2>📄 CollabSpace</h2>

        <div className="profile">
          <span>
            Welcome, {currentUser?.username || 'User'}
          </span>
          <button onClick={logout}>Logout</button>
        </div>
      </header>

      <main className="main-content">
        {selectedDoc ? (
          <div className="editor">
            <button
              className="create-btn"
              onClick={closeDocument}
            >
              ← Back to Documents
            </button>

            {isOwner && (
              <button
                className="create-btn"
                onClick={() => {
                  setShowSharePanel(value => !value);
                  setShowVersions(false);
                }}
              >
                {showSharePanel
                  ? 'Close Sharing'
                  : 'Share Document'}
              </button>
            )}

            <button
              className="create-btn"
              onClick={() => fetchVersions(selectedDoc.id)}
            >
              Version History
            </button>

            <p>
              Access: <strong>{permission}</strong>
            </p>

            {showSharePanel && isOwner && (
              <SharePanel
                documentId={selectedDoc.id}
                token={token}
                onClose={() => setShowSharePanel(false)}
              />
            )}

            {showVersions && (
              <div className="version-history">
                <h2>Document Version History</h2>

                <button
                  className="create-btn"
                  onClick={() => setShowVersions(false)}
                >
                  Close History
                </button>

                {versions.length === 0 ? (
                  <p>No previous versions found.</p>
                ) : (
                  versions.map(version => (
                    <div
                      className="version-card"
                      key={version.id}
                    >
                      <h3>{version.title}</h3>
                      <p>Version ID: {version.id}</p>
                      <p>
                        Saved:{' '}
                        {new Date(
                          version.created_at
                        ).toLocaleString()}
                      </p>

                      {canEdit && (
                        <button
                          className="create-btn"
                          onClick={() =>
                            restoreVersion(version.id)
                          }
                        >
                          Restore This Version
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            <input
              className="title-input"
              value={selectedDoc.title || ''}
              onChange={e => updateTitle(e.target.value)}
              placeholder="Document title"
              readOnly={!canEdit}
            />

            {permission === 'viewer' ? (
              <ReadOnlyEditor
                content={selectedDoc.content}
              />
            ) : (
              <RichTextEditor
                key={selectedDoc.id}
                documentId={selectedDoc.id}
                content={selectedDoc.content}
                onChange={updateContent}
                editorRef={editorRef}
                currentUser={currentUser}
              />
            )}
          </div>
        ) : (
          <>
            <h1>Your Workspace</h1>
            <p>
              Create, organize and collaborate on documents.
            </p>

            <button
              className="create-btn"
              onClick={createDocument}
              disabled={loadingDocument}
            >
              + Create New Document
            </button>

            <h2 className="section-title">My Documents</h2>

            {loadingDocument && (
              <p>Opening document...</p>
            )}

            <div className="documents">
              {documents.map(doc => {
                const docPermission =
                  doc.permission || 'owner';

                return (
                  <div
                    className="document-card"
                    key={doc.id}
                    onClick={() => openDocument(doc.id)}
                  >
                    <span>📄</span>
                    <h3>{doc.title}</h3>
                    <p>Access: {docPermission}</p>
                    <p>Click to open document</p>

                    {docPermission === 'owner' && (
                      <button
                        className="delete-btn"
                        onClick={e => {
                          e.stopPropagation();
                          deleteDocument(doc.id);
                        }}
                      >
                        🗑️ Delete
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default App;
