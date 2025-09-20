// Simple development server for browser extension
const http = require('http');
const fs = require('fs');
const path = require('path');

const port = 5000;

// MIME types for different file extensions
const mimeTypes = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  // Set CORS headers for development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  let filePath = '.' + req.url;
  
  // Default to index.html for root requests
  if (filePath === './') {
    filePath = './extension-info.html';
  }

  // Get file extension
  const extname = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[extname] || 'application/octet-stream';

  // Check if file exists
  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (error.code === 'ENOENT') {
        // File not found
        res.writeHead(404, { 'Content-Type': 'text/html' });
        res.end(`
          <html>
            <head><title>AI Text Detective - Development</title></head>
            <body>
              <h1>AI Text Detective Browser Extension</h1>
              <p>Extension files are ready for loading into your browser.</p>
              <h2>Installation Instructions:</h2>
              <ol>
                <li>Open Chrome/Edge and go to <code>chrome://extensions/</code></li>
                <li>Enable "Developer mode" (toggle in top right)</li>
                <li>Click "Load unpacked" button</li>
                <li>Select this project folder</li>
                <li>The extension should now appear in your browser</li>
              </ol>
              <h2>Extension Files:</h2>
              <ul>
                <li><a href="/manifest.json">manifest.json</a></li>
                <li><a href="/content.js">content.js</a></li>
                <li><a href="/background.js">background.js</a></li>
                <li><a href="/popup.html">popup.html</a></li>
                <li><a href="/popup.js">popup.js</a></li>
                <li><a href="/styles.css">styles.css</a></li>
              </ul>
            </body>
          </html>
        `);
      } else {
        // Server error
        res.writeHead(500);
        res.end('Server Error: ' + error.code);
      }
    } else {
      // Success
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content, 'utf-8');
    }
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`AI Text Detective extension development server running at http://0.0.0.0:${port}/`);
  console.log('Extension files are ready for browser installation.');
  console.log('Use the browser developer mode to load the extension from this directory.');
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down development server...');
  server.close(() => {
    process.exit(0);
  });
});