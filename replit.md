# AI Text Detective Browser Extension

## Overview

AI Text Detective is a browser extension that automatically detects and highlights AI-generated text on web pages. The project consists of a secure backend proxy server that communicates with OpenAI's API and a browser extension with content scripts that analyze text in real-time. The extension provides subtle visual indicators for potentially AI-generated content while maintaining user privacy and API key security.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Browser Extension Architecture
The extension follows the Manifest V3 standard with a service worker background script architecture. Content scripts inject into all web pages to analyze text nodes, while a background service worker handles communication with the backend proxy. The popup interface provides user controls for enabling/disabling detection and adjusting sensitivity levels.

### Backend Proxy Server
A Node.js Express server acts as a secure proxy between the browser extension and OpenAI's API. This design prevents exposing API keys in the browser environment. The server implements CORS restrictions to only allow browser extension origins and uses custom authentication headers for additional security.

### Text Detection Pipeline
The system processes text through a multi-stage pipeline: content scripts identify text nodes using DOM mutation observers, text is sent to the background script which forwards requests to the backend proxy, the proxy calls OpenAI's API for AI detection analysis, and results are cached and returned to highlight suspicious content with visual indicators.

### Security Model
Authentication is handled through a shared secret stored in Chrome's sync storage and validated on the backend. CORS policies restrict access to browser extension origins only. API keys are kept secure on the server side and never exposed to the browser environment.

### Caching Strategy
The extension implements client-side caching in the background script to reduce API calls and improve performance. Results are cached for 30 minutes with cache keys generated from text content and sensitivity settings.

### User Interface Design
The extension uses subtle highlighting with yellow-tinted backgrounds and left borders to indicate potentially AI-generated text. A tooltip system provides confidence scores on hover. The popup interface offers toggle controls and sensitivity adjustment options.

## External Dependencies

### OpenAI API Integration
The backend server integrates with OpenAI's API using the official JavaScript SDK. The system is configured to use GPT-5 as the default model for AI text detection analysis.

### Chrome Extension APIs
The extension leverages Chrome's storage API for settings persistence, runtime messaging for communication between scripts, and scripting permissions for content injection across all websites.

### Node.js Backend Stack
The server runs on Express.js framework with CORS middleware for cross-origin handling. Additional dependencies include the crypto module for secure secret generation and the OpenAI SDK for API communication.

### Browser Compatibility
The extension targets Chromium-based browsers using Manifest V3 specifications, with content scripts designed to work across all web page origins and dynamic content loading scenarios.