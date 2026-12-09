// Editor API for the portfolio: reads/writes src/data/portfolioData.json and media under public/.
// Used by `npm run dev:server` (see server/index.js) and embedded in the desktop app (desktop/main.ts).

import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import cors from 'cors';
import multer from 'multer';
import { processWorkImage } from './images.js';
import { translateText, translationUnavailableReason, listModels, resolveTranslationConfig } from './translate.js';
import { createDeployTracker } from './deploy.js';

// Origins allowed to call the API in dev (Vite dev server + ngrok tunnels).
export const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://uncorroborated-divergent-kyleigh.ngrok-free.dev',
  'https://df57-176-223-61-45.ngrok-free.app',
];

// Set by createServer(). One editor server per process.
const ctx = {
  repoRoot: '',
  mode: 'dev', // 'dev' (developer checkout) | 'desktop' (app-managed clone)
  settings: null, // { get, getPublic, update } from ./settings.js
  publisher: null, // from ./publish.js
  deploy: null, // from ./deploy.js: follows a publish until the website runs it
  hooks: {}, // host callbacks: getState(), onSetup(settings), exportClientConfig(settings)
};

const router = express.Router();

const dataFile = () => path.join(ctx.repoRoot, 'src', 'data', 'portfolioData.json');
const publicDir = () => path.join(ctx.repoRoot, 'public');
const isReady = () => Boolean(ctx.repoRoot) && fs.existsSync(dataFile());

// ---- Live updates (Server-Sent Events) ----------------------------------------------------
const eventClients = new Set();

/** Push an event to every open editor window. */
export function broadcast(event, data = {}) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of eventClients) res.write(payload);
}

// Helper function to read portfolioData.json
function readPortfolioData() {
  return JSON.parse(fs.readFileSync(dataFile(), 'utf-8'));
}

// Helper function to write portfolioData.json (atomically, then tell open windows to refresh)
function writePortfolioData(data) {
  const file = dataFile();
  const tmp = path.join(os.tmpdir(), `portfolioData-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Different volume (EXDEV): fall back to a plain write.
    fs.writeFileSync(file, fs.readFileSync(tmp));
    fs.rmSync(tmp, { force: true });
  }
  broadcast('data-changed');
}

// Routes that need the website files to exist answer 503 until the first-run clone is done.
const ALWAYS_AVAILABLE = ['/api/health', '/api/app', '/api/events', '/api/settings', '/api/setup', '/api/deploy'];
router.use('/api', (req, res, next) => {
  if (isReady() || ALWAYS_AVAILABLE.some((p) => req.originalUrl.startsWith(p))) return next();
  res.status(503).json({ error: 'The website files are not ready yet. Finish setup first.' });
});

// Multer storage for work gallery uploads (temporary upload directory)
const workUploadStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(os.tmpdir(), 'portfolio-uploads');
    fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `work-upload-${timestamp}${ext}`);
  },
});

const workUpload = multer({
  storage: workUploadStorage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|webp/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'));
    }
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// Every list of works in the data (works.<section>). camaradas: Proyecto CAMARAdas, one per continent.
const WORK_SECTIONS = ['theaterDirector', 'actress', 'movieDirector', 'assistantDirection', 'camaradas'];
// Proyecto CAMARAdas continents, in the order shown on the page
const CAMARADAS_CONTINENTS = ['america', 'africa', 'asia', 'oceania'];

// Find a work by numeric ID across all categories
function findWorkById(portfolioData, workId) {
  if (!portfolioData.works) return null;
  const sections = WORK_SECTIONS;
  for (const section of sections) {
    const arr = portfolioData.works[section];
    if (Array.isArray(arr)) {
      const index = arr.findIndex((w) => w.id === workId);
      if (index !== -1) {
        return { section, index, work: arr[index] };
      }
    }
  }
  return null;
}

// Get next available work ID across all categories
function getNextWorkId(portfolioData) {
  if (!portfolioData.works) return 1;
  let maxId = 0;
  const sections = WORK_SECTIONS;
  for (const section of sections) {
    const arr = portfolioData.works[section];
    if (Array.isArray(arr)) {
      for (const work of arr) {
        if (work && typeof work.id === 'number' && work.id > maxId) {
          maxId = work.id;
        }
      }
    }
  }
  return maxId + 1;
}

// Helper function to set nested property using dot notation path
// Supports array indices like "works.theaterDirector[0].title.en"
function setNestedProperty(obj, path, value) {
  const keys = path.split('.');
  let current = obj;
  
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    const arrayMatch = key.match(/^(\w+)\[(\d+)\]$/);
    
    if (arrayMatch) {
      const arrayName = arrayMatch[1];
      const index = parseInt(arrayMatch[2], 10);
      
      if (!(arrayName in current)) {
        current[arrayName] = [];
      }
      if (!Array.isArray(current[arrayName])) {
        throw new Error(`Expected array at ${arrayName}, got ${typeof current[arrayName]}`);
      }
      if (current[arrayName][index] === undefined) {
        current[arrayName][index] = {};
      }
      current = current[arrayName][index];
    } else {
      if (!(key in current)) {
        current[key] = {};
      }
      current = current[key];
    }
  }
  
  // Set the final value
  const finalKey = keys[keys.length - 1];
  const finalArrayMatch = finalKey.match(/^(\w+)\[(\d+)\]$/);
  
  if (finalArrayMatch) {
    const arrayName = finalArrayMatch[1];
    const index = parseInt(finalArrayMatch[2], 10);
    if (!(arrayName in current)) {
      current[arrayName] = [];
    }
    current[arrayName][index] = value;
  } else {
    current[finalKey] = value;
  }
}

// Helper function to get nested property using dot notation path
function getNestedProperty(obj, path) {
  const keys = path.split('.');
  let current = obj;
  for (const key of keys) {
    const arrayMatch = key.match(/^(\w+)\[(\d+)\]$/);
    
    if (arrayMatch) {
      const arrayName = arrayMatch[1];
      const index = parseInt(arrayMatch[2], 10);
      if (!(arrayName in current) || !Array.isArray(current[arrayName])) {
        return undefined;
      }
      current = current[arrayName][index];
    } else {
      if (!(key in current)) {
        return undefined;
      }
      current = current[key];
    }
    
    if (current === undefined || current === null) {
      return undefined;
    }
  }
  return current;
}

// Upload work gallery image (used by Works detail page photo gallery)
// Each image is uploaded individually; it is resized/compressed with sharp (no watermark)
// and appended to the end of the corresponding work's images array in portfolioData.json
router.post('/api/works/:workId/images', workUpload.single('image'), async (req, res) => {
  try {
    console.log('=== WORK IMAGE UPLOAD REQUEST ===');
    console.log('File:', req.file ? req.file.originalname : 'No file');
    console.log('Params:', req.params);

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const workId = Number(req.params.workId);
    if (!workId || Number.isNaN(workId)) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Invalid workId' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;
    console.log(`Uploading image for work ${workId} in section ${section} at index ${index}`);

    // Derive directory name from existing thumbnail or first image
    let baseFolder = 'misc';
    const basePath =
      (work.thumbnail && typeof work.thumbnail === 'string' && work.thumbnail) ||
      (work.images && work.images.length > 0 && work.images[0].url);

    if (basePath && typeof basePath === 'string' && basePath.startsWith('/works/')) {
      const segments = basePath.split('/');
      if (segments.length >= 3 && segments[2]) {
        baseFolder = segments[2];
      }
    }

    const worksDir = path.join(publicDir(), 'works', baseFolder);
    if (!fs.existsSync(worksDir)) {
      fs.mkdirSync(worksDir, { recursive: true });
    }

    const filename = `work-${Date.now()}.jpg`;
    const destPath = path.join(worksDir, filename);

    // Process image (resize + compress, no watermark)
    const result = await processWorkImage(req.file.path, destPath);

    // Remove temp upload
    fs.unlinkSync(req.file.path);

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to process image' });
    }

    const urlPath = `/works/${baseFolder}/${filename}`;

    // Append new image to the end of the work's images array
    if (!Array.isArray(work.images)) {
      work.images = [];
    }

    work.images.push({
      url: urlPath,
      caption: {
        en: 'Scene from the play',
        es: 'Escena de la obra',
      },
    });

    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    console.log(`✅ Added new image to work ${workId}: ${urlPath}`);

    res.json({
      success: true,
      image: {
        url: urlPath,
        index: work.images.length - 1,
      },
    });
  } catch (error) {
    console.error('Work image upload error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message });
  }
});

// Delete a work gallery image (remove from JSON and, if local, from disk)
router.delete('/api/works/:workId/images', async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    const { url } = req.body || {};

    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Image URL is required' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;
    if (!Array.isArray(work.images)) {
      return res.status(404).json({ error: 'No images found for this work' });
    }

    const imageIndex = work.images.findIndex((img) => img && img.url === url);
    if (imageIndex === -1) {
      return res.status(404).json({ error: 'Image not found in work gallery' });
    }

    // Remove from images array
    const [removed] = work.images.splice(imageIndex, 1);
    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    // If this is a local file under /works/, try to delete it from disk
    if (typeof removed.url === 'string' && removed.url.startsWith('/works/')) {
      const filePath = path.join(publicDir(), removed.url);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (fsErr) {
        console.warn('Failed to delete image file from disk:', fsErr);
      }
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Delete work image error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Reorder work gallery images
router.put('/api/works/:workId/images/reorder', async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    const { imageUrl, newIndex } = req.body || {}; // newIndex: target position (0-based)

    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }
    if (!imageUrl || typeof imageUrl !== 'string') {
      return res.status(400).json({ error: 'Image URL is required' });
    }
    if (newIndex === undefined || typeof newIndex !== 'number' || newIndex < 0) {
      return res.status(400).json({ error: 'newIndex must be a non-negative number' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;
    if (!Array.isArray(work.images) || work.images.length < 2) {
      return res.status(400).json({ error: 'Need at least 2 images to reorder' });
    }

    const currentIndex = work.images.findIndex((img) => img && img.url === imageUrl);
    if (currentIndex === -1) {
      return res.status(404).json({ error: 'Image not found in work gallery' });
    }

    if (newIndex >= work.images.length) {
      return res.status(400).json({ error: `newIndex must be less than ${work.images.length}` });
    }

    if (currentIndex === newIndex) {
      // No change needed
      return res.json({ success: true, images: work.images });
    }

    // Remove image from current position
    const [movedImage] = work.images.splice(currentIndex, 1);
    // Insert at new position
    work.images.splice(newIndex, 0, movedImage);

    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    console.log(`✅ Reordered image in work ${workId} from index ${currentIndex} to ${newIndex}`);

    res.json({ success: true, images: work.images, work });
  } catch (error) {
    console.error('Reorder work images error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Favorites API: manage hero slideshow favorites (list of image URLs)
router.get('/api/favorites', (req, res) => {
  try {
    const data = readPortfolioData();
    const favorites = (data.home && Array.isArray(data.home.favorites))
      ? data.home.favorites
      : [];
    res.json({ favorites });
  } catch (error) {
    console.error('Get favorites error:', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/favorites', (req, res) => {
  try {
    const { url, favorite } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'url is required' });
    }

    const data = readPortfolioData();
    if (!data.home) data.home = {};
    if (!Array.isArray(data.home.favorites)) data.home.favorites = [];

    const current = new Set(data.home.favorites);

    // favorite: true → add, false → remove; if undefined, toggle
    let shouldFavorite = favorite;
    if (typeof shouldFavorite !== 'boolean') {
      shouldFavorite = !current.has(url);
    }

    if (shouldFavorite) {
      current.add(url);
    } else {
      current.delete(url);
    }

    data.home.favorites = Array.from(current);
    writePortfolioData(data);

    res.json({ favorites: data.home.favorites });
  } catch (error) {
    console.error('Update favorites error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update portfolio data endpoint
router.put('/api/portfolio', async (req, res) => {
  try {
    const { path: dataPath, value, language } = req.body;
    
    console.log('=== UPDATE PORTFOLIO DATA REQUEST ===');
    console.log(`Path: ${dataPath}`);
    console.log(`Value: ${value !== undefined ? String(value).substring(0, 100) + (String(value).length > 100 ? '...' : '') : 'undefined'}`);
    console.log(`Language: ${language || 'N/A'}`);
    
    if (!dataPath || value === undefined) {
      return res.status(400).json({ error: 'path and value are required' });
    }
    
    // Base path without language suffix (e.g., works.theaterDirector[0].description)
    let basePath = dataPath;
    if (dataPath.endsWith('.en') || dataPath.endsWith('.es')) {
      basePath = dataPath.replace(/\.(en|es)$/, '');
    }

    // Determine primary language (the one being directly edited)
    const primaryLang = language === 'es' || language === 'en' ? language : undefined;

    // Primary path to update
    let primaryPath = dataPath;
    if (primaryLang) {
      if (dataPath.endsWith('.en') || dataPath.endsWith('.es')) {
        primaryPath = dataPath.replace(/\.(en|es)$/, `.${primaryLang}`);
      } else {
        primaryPath = `${dataPath}.${primaryLang}`;
      }
    }

    // Auto-translate to the other language first (it can take a few seconds), so the
    // read-modify-write of the JSON below is not interleaved with other saves.
    const otherLang = primaryLang === 'en' ? 'es' : 'en';
    let otherValue = primaryLang ? req.body[otherLang] : undefined; // Optional explicit value
    let translation = null; // reported back so the UI can say when it was skipped

    if (primaryLang && !otherValue && String(value).trim()) {
      const cfg = ctx.settings?.get().translation;
      const reason = translationUnavailableReason(cfg);
      if (reason) {
        translation = { translated: false, reason };
      } else {
        try {
          otherValue = await translateText(value, primaryLang, otherLang, cfg);
          translation = { translated: true, language: otherLang };
        } catch (error) {
          const message = (error && error.message) || String(error);
          console.warn('⚠️ Auto-translation failed, keeping only primary language:', message);
          translation = { translated: false, reason: message };
        }
      }
    }

    const portfolioData = readPortfolioData();
    setNestedProperty(portfolioData, primaryPath, value);
    if (primaryLang && otherValue) {
      setNestedProperty(portfolioData, `${basePath}.${otherLang}`, otherValue);
    }
    writePortfolioData(portfolioData);

    console.log(`✅ Successfully updated portfolio data at path: ${primaryPath}`);
    res.json({ success: true, message: 'Portfolio data updated successfully', translation });
  } catch (error) {
    console.error('Error updating portfolio data:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get portfolio data endpoint (for reading current state)
router.get('/api/portfolio', (req, res) => {
  try {
    const { path: dataPath } = req.query;
    
    const portfolioData = readPortfolioData();
    
    if (dataPath) {
      const value = getNestedProperty(portfolioData, dataPath);
      res.json({ value });
    } else {
      res.json(portfolioData);
    }
  } catch (error) {
    console.error('Error reading portfolio data:', error);
    res.status(500).json({ error: error.message });
  }
});

// Upload thumbnail for new work (processes and returns URL)
router.post('/api/works/thumbnail', workUpload.single('thumbnail'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No thumbnail file uploaded' });
    }

    // Create a folder for the new work (using timestamp)
    const timestamp = Date.now();
    const baseFolder = `work-${timestamp}`;
    const worksDir = path.join(publicDir(), 'works', baseFolder);
    if (!fs.existsSync(worksDir)) {
      fs.mkdirSync(worksDir, { recursive: true });
    }

    // Always use .jpg extension for thumbnails (better compression)
    const filename = `thumbnail.jpg`;
    const destPath = path.join(worksDir, filename);

    // Process image (resize + compress, no watermark)
    const result = await processWorkImage(req.file.path, destPath);
    fs.unlinkSync(req.file.path); // Clean up temp file

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to process thumbnail' });
    }

    const urlPath = `/works/${baseFolder}/${filename}`;
    res.json({ url: urlPath, folder: baseFolder });
  } catch (error) {
    console.error('Thumbnail upload error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message });
  }
});

// Update thumbnail for existing work
router.put('/api/works/:workId/thumbnail', workUpload.single('thumbnail'), async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No thumbnail file uploaded' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;

    // Derive directory name from existing thumbnail or first image
    let baseFolder = 'misc';
    const basePath =
      (work.thumbnail && typeof work.thumbnail === 'string' && work.thumbnail) ||
      (work.images && work.images.length > 0 && work.images[0].url);

    if (basePath && typeof basePath === 'string' && basePath.startsWith('/works/')) {
      const segments = basePath.split('/');
      if (segments.length >= 3 && segments[2]) {
        baseFolder = segments[2];
      }
    }

    const worksDir = path.join(publicDir(), 'works', baseFolder);
    if (!fs.existsSync(worksDir)) {
      fs.mkdirSync(worksDir, { recursive: true });
    }

    // Delete old thumbnail if it exists and is a local file
    if (work.thumbnail && typeof work.thumbnail === 'string' && work.thumbnail.startsWith('/works/')) {
      const oldThumbPath = path.join(publicDir(), work.thumbnail);
      if (fs.existsSync(oldThumbPath)) {
        try {
          fs.unlinkSync(oldThumbPath);
        } catch (err) {
          console.warn(`Could not delete old thumbnail: ${oldThumbPath}`, err);
        }
      }
    }

    // Generate unique filename based on timestamp
    const timestamp = Date.now();
    const filename = `thumbnail-${timestamp}.jpg`;
    const destPath = path.join(worksDir, filename);

    // Process image (resize + compress, no watermark)
    const result = await processWorkImage(req.file.path, destPath);
    fs.unlinkSync(req.file.path); // Clean up temp file

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to process thumbnail' });
    }

    const urlPath = `/works/${baseFolder}/${filename}`;

    // Update work thumbnail
    work.thumbnail = urlPath;
    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    res.json({ success: true, thumbnail: urlPath, work });
  } catch (error) {
    console.error('Thumbnail update error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message });
  }
});

// Create a new work
router.post('/api/works', async (req, res) => {
  try {
    const { category, title, year, description, thumbnail, movieSubsection, continent } = req.body;

    const categories = WORK_SECTIONS;
    if (!category || !categories.includes(category)) {
      return res.status(400).json({ error: `Invalid category. Must be one of: ${categories.join(', ')}` });
    }
    // Proyecto CAMARAdas: projects belong to a continent and have no year
    if (category === 'camaradas' && !CAMARADAS_CONTINENTS.includes(continent)) {
      return res.status(400).json({ error: `continent must be one of: ${CAMARADAS_CONTINENTS.join(', ')}` });
    }
    if (movieSubsection !== undefined && (category !== 'movieDirector' || movieSubsection !== 'handMadeCinema')) {
      return res.status(400).json({ error: 'movieSubsection can only be "handMadeCinema", for movieDirector works' });
    }
    if (!title || typeof title !== 'object') {
      return res.status(400).json({ error: 'Title is required and must be an object with language keys' });
    }
    if (category !== 'camaradas' && (!year || typeof year !== 'number')) {
      return res.status(400).json({ error: 'Year is required and must be a number' });
    }
    if (!description || typeof description !== 'object') {
      return res.status(400).json({ error: 'Description is required and must be an object with language keys' });
    }
    if (!thumbnail || typeof thumbnail !== 'string') {
      return res.status(400).json({ error: 'Thumbnail URL is required' });
    }

    // Fill the missing language by translation when it is set up, else copy the text.
    let translation = null;
    const fillOther = async (field) => {
      const from = field.es ? 'es' : 'en';
      const to = from === 'es' ? 'en' : 'es';
      const text = field[from] || '';
      if (field[to] || !text) return { en: field.en || text, es: field.es || text };
      const cfg = ctx.settings?.get().translation;
      const reason = translationUnavailableReason(cfg);
      if (reason) {
        translation = { translated: false, reason };
        return { [from]: text, [to]: text };
      }
      try {
        const other = await translateText(text, from, to, cfg);
        translation = translation || { translated: true, language: to };
        return { [from]: text, [to]: other };
      } catch (err) {
        console.warn('⚠️ Auto-translation of the new work failed, copying the text:', err.message);
        translation = { translated: false, reason: err.message };
        return { [from]: text, [to]: text };
      }
    };

    // Translate before reading the data file: it can take seconds, and other edits may land meanwhile.
    const workTitle = await fillOther(title);
    const workDescription = await fillOther(description);

    const portfolioData = readPortfolioData();
    
    // Ensure the category array exists
    if (!portfolioData.works) portfolioData.works = {};
    if (!Array.isArray(portfolioData.works[category])) {
      portfolioData.works[category] = [];
    }

    // Get next available ID
    const newId = getNextWorkId(portfolioData);

    // Create new work object
    const newWork = {
      id: newId,
      title: workTitle,
      description: workDescription,
      thumbnail,
      images: [],
      videos: [],
      ...(typeof year === 'number' ? { year } : {}),
      ...(movieSubsection ? { movieSubsection } : {}),
      ...(category === 'camaradas' ? { continent } : {}),
    };

    // Add to the category array
    portfolioData.works[category].push(newWork);
    writePortfolioData(portfolioData);

    console.log(`✅ Created new work with id ${newId} in category ${category}`);

    res.json({ success: true, work: newWork, translation });
  } catch (error) {
    console.error('Create work error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Add a video to a work
router.post('/api/works/:workId/videos', async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    const { url } = req.body || {};

    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }
    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'Video URL is required' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;

    // Validate URL is YouTube or Vimeo
    const isYouTube = /(?:youtube\.com|youtu\.be)/.test(url);
    const isVimeo = /vimeo\.com/.test(url);

    if (!isYouTube && !isVimeo) {
      return res.status(400).json({ error: 'URL must be a YouTube or Vimeo link' });
    }

    // Extract thumbnail URL
    let thumbnail = '';
    if (isYouTube) {
      const youtubeIdMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&\n?#]+)/);
      if (youtubeIdMatch && youtubeIdMatch[1]) {
        thumbnail = `https://img.youtube.com/vi/${youtubeIdMatch[1]}/maxresdefault.jpg`;
      }
    } else if (isVimeo) {
      const vimeoIdMatch = url.match(/vimeo\.com\/(\d+)/);
      if (vimeoIdMatch && vimeoIdMatch[1]) {
        // Vimeo thumbnails require API call, but we can use a placeholder or fetch
        thumbnail = `https://vumbnail.com/${vimeoIdMatch[1]}.jpg`;
      }
    }

    // Initialize videos array if it doesn't exist
    if (!Array.isArray(work.videos)) {
      work.videos = [];
    }

    // Add new video
    const newVideo = {
      url: url.trim(),
      thumbnail,
    };

    work.videos.push(newVideo);
    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    console.log(`✅ Added video to work ${workId}`);

    res.json({ success: true, video: newVideo });
  } catch (error) {
    console.error('Add video error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Remove a video from a work (by its URL). A video file stored with the site is deleted too.
router.delete('/api/works/:workId/videos', async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';

    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }
    if (!url) {
      return res.status(400).json({ error: 'Video URL is required' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);
    if (!found) {
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;
    const videoIndex = Array.isArray(work.videos)
      ? work.videos.findIndex((v) => v && typeof v.url === 'string' && v.url.trim() === url)
      : -1;
    if (videoIndex === -1) {
      return res.status(404).json({ error: 'Video not found in this work' });
    }

    const [removed] = work.videos.splice(videoIndex, 1);
    portfolioData.works[section][index] = work;
    writePortfolioData(portfolioData);

    // A file stored with the site (e.g. /works/persona/persona-teaser.mp4): delete it unless still used
    const file = removed.url.trim();
    if (file.startsWith('/works/') && !JSON.stringify(portfolioData).includes(JSON.stringify(file))) {
      const filePath = path.join(publicDir(), file);
      try {
        if (filePath.startsWith(publicDir() + path.sep) && fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (fsErr) {
        console.warn('Failed to delete video file from disk:', fsErr);
      }
    }

    console.log(`✅ Removed video from work ${workId}`);
    res.json({ success: true, work });
  } catch (error) {
    console.error('Delete video error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Proyecto CAMARAdas: replace the picture of a continent card
router.put('/api/camaradas/:continent/image', workUpload.single('image'), async (req, res) => {
  const tmp = req.file?.path;
  try {
    const { continent } = req.params;
    if (!CAMARADAS_CONTINENTS.includes(continent)) {
      return res.status(400).json({ error: `continent must be one of: ${CAMARADAS_CONTINENTS.join(', ')}` });
    }
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });

    const dir = path.join(publicDir(), 'camaradas');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `${continent}-${Date.now()}.jpg`;
    const result = await processWorkImage(tmp, path.join(dir, filename));
    if (!result.success) return res.status(500).json({ error: result.error || 'Failed to process image' });
    const url = `/camaradas/${filename}`;

    const portfolioData = readPortfolioData();
    portfolioData.camaradas ??= {};
    portfolioData.camaradas.continents ??= {};
    const entry = (portfolioData.camaradas.continents[continent] ??= {});
    const previous = entry.image;
    entry.image = url;
    writePortfolioData(portfolioData);

    // Remove the picture it replaces
    if (typeof previous === 'string' && previous.startsWith('/camaradas/')) {
      const old = path.join(publicDir(), previous);
      if (old.startsWith(dir + path.sep)) fs.rmSync(old, { force: true });
    }
    res.json({ success: true, url });
  } catch (error) {
    console.error('Continent image upload error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (tmp) fs.rmSync(tmp, { force: true });
  }
});

// Reorder works within a category
router.put('/api/works/reorder', async (req, res) => {
  try {
    const { category, workId, newIndex } = req.body;

    if (!category || workId === undefined || newIndex === undefined) {
      return res.status(400).json({ error: 'category, workId, and newIndex are required' });
    }

    const validCategories = WORK_SECTIONS;
    if (!validCategories.includes(category)) {
      return res.status(400).json({ error: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
    }

    const portfolioData = readPortfolioData();
    const works = portfolioData.works[category];

    if (!Array.isArray(works)) {
      return res.status(400).json({ error: `Category ${category} does not exist or is not an array` });
    }

    const currentIndex = works.findIndex((w) => w.id === Number(workId));
    if (currentIndex === -1) {
      return res.status(404).json({ error: `Work with id ${workId} not found in category ${category}` });
    }

    const getMovieSubsection = (work) =>
      work && work.movieSubsection === 'handMadeCinema' ? 'handMadeCinema' : 'main';

    if (category === 'movieDirector') {
      const subsection = req.body.subsection === 'handMadeCinema' ? 'handMadeCinema' : 'main';
      const groupWorks = works.filter((w) => getMovieSubsection(w) === subsection);
      const groupIndex = groupWorks.findIndex((w) => w.id === Number(workId));
      if (groupIndex === -1) {
        return res.status(404).json({ error: `Work with id ${workId} not found in movieDirector subsection ${subsection}` });
      }
      if (newIndex < 0 || newIndex >= groupWorks.length) {
        return res.status(400).json({ error: `newIndex must be between 0 and ${groupWorks.length - 1}` });
      }

      const [movedWork] = groupWorks.splice(groupIndex, 1);
      groupWorks.splice(newIndex, 0, movedWork);

      const mainWorks = subsection === 'main' ? groupWorks : works.filter((w) => getMovieSubsection(w) === 'main');
      const handMadeWorks =
        subsection === 'handMadeCinema' ? groupWorks : works.filter((w) => getMovieSubsection(w) === 'handMadeCinema');

      portfolioData.works.movieDirector = [...mainWorks, ...handMadeWorks];
    } else if (category === 'camaradas') {
      // Proyecto CAMARAdas: newIndex is the position among the projects of the same continent;
      // projects of other continents keep their places.
      const continent = works[currentIndex].continent;
      const slots = works.map((w, i) => (w.continent === continent ? i : -1)).filter((i) => i !== -1);
      const group = slots.map((i) => works[i]);
      if (newIndex < 0 || newIndex >= group.length) {
        return res.status(400).json({ error: `newIndex must be between 0 and ${group.length - 1}` });
      }
      const from = group.findIndex((w) => w.id === Number(workId));
      const [moved] = group.splice(from, 1);
      group.splice(newIndex, 0, moved);
      slots.forEach((slot, k) => {
        works[slot] = group[k];
      });
    } else {
      if (newIndex < 0 || newIndex >= works.length) {
        return res.status(400).json({ error: `newIndex must be between 0 and ${works.length - 1}` });
      }

      const [work] = works.splice(currentIndex, 1);
      works.splice(newIndex, 0, work);
    }

    writePortfolioData(portfolioData);

    console.log(`✅ Reordered work ${workId} in category ${category} from index ${currentIndex} to ${newIndex}`);

    res.json({ success: true, works: portfolioData.works[category] });
  } catch (error) {
    console.error('Reorder works error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete a work and all its associated images
router.delete('/api/works/:workId', async (req, res) => {
  try {
    const workId = Number(req.params.workId);
    if (!workId || Number.isNaN(workId)) {
      return res.status(400).json({ error: 'Invalid workId' });
    }

    const portfolioData = readPortfolioData();
    const found = findWorkById(portfolioData, workId);

    if (!found) {
      return res.status(404).json({ error: `Work with id ${workId} not found` });
    }

    const { section, index, work } = found;

    // Collect all image paths to delete
    const imagesToDelete = [];

    // Add thumbnail if it's a local file
    if (work.thumbnail && typeof work.thumbnail === 'string' && work.thumbnail.startsWith('/works/')) {
      imagesToDelete.push(work.thumbnail);
    }

    // Add all gallery images if they're local files
    if (Array.isArray(work.images)) {
      for (const img of work.images) {
        if (img && img.url && typeof img.url === 'string' && img.url.startsWith('/works/')) {
          imagesToDelete.push(img.url);
        }
      }
    }

    // Delete all image files from disk
    for (const imagePath of imagesToDelete) {
      const filePath = path.join(publicDir(), imagePath);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`Deleted image: ${imagePath}`);
        }
      } catch (fsErr) {
        console.warn(`Failed to delete image ${imagePath}:`, fsErr);
      }
    }

    // Try to delete the work's folder if it exists and is empty
    if (work.thumbnail && typeof work.thumbnail === 'string' && work.thumbnail.startsWith('/works/')) {
      const segments = work.thumbnail.split('/');
      if (segments.length >= 3 && segments[2]) {
        const workFolder = path.join(publicDir(), 'works', segments[2]);
        try {
          if (fs.existsSync(workFolder)) {
            const files = fs.readdirSync(workFolder);
            if (files.length === 0) {
              fs.rmdirSync(workFolder);
              console.log(`Deleted empty work folder: ${segments[2]}`);
            }
          }
        } catch (fsErr) {
          console.warn(`Failed to delete work folder ${segments[2]}:`, fsErr);
        }
      }
    }

    // Remove work from JSON
    portfolioData.works[section].splice(index, 1);
    writePortfolioData(portfolioData);

    console.log(`✅ Deleted work ${workId} from section ${section}`);

    res.json({ success: true, deletedImages: imagesToDelete.length });
  } catch (error) {
    console.error('Delete work error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Upload gallery image for news/performance page
router.post('/api/news/gallery', workUpload.single('image'), async (req, res) => {
  try {
    console.log('=== NEWS GALLERY IMAGE UPLOAD REQUEST ===');
    console.log('File:', req.file ? req.file.originalname : 'No file');

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const portfolioData = readPortfolioData();
    
    // Create news gallery directory
    const galleryDir = path.join(publicDir(), 'news', 'gallery');
    if (!fs.existsSync(galleryDir)) {
      fs.mkdirSync(galleryDir, { recursive: true });
    }

    const filename = `gallery-${Date.now()}.jpg`;
    const destPath = path.join(galleryDir, filename);

    // Process image (resize + compress, no watermark)
    const result = await processWorkImage(req.file.path, destPath);

    // Remove temp upload
    fs.unlinkSync(req.file.path);

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to process image' });
    }

    const urlPath = `/news/gallery/${filename}`;

    // Initialize newsPage if it doesn't exist
    if (!portfolioData.newsPage) {
      portfolioData.newsPage = {};
    }
    if (!Array.isArray(portfolioData.newsPage.gallery)) {
      portfolioData.newsPage.gallery = [];
    }

    // Append new image to gallery
    portfolioData.newsPage.gallery.push(urlPath);
    writePortfolioData(portfolioData);

    console.log(`✅ Added new image to news gallery: ${urlPath}`);

    res.json({
      success: true,
      url: urlPath,
    });
  } catch (error) {
    console.error('News gallery image upload error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message });
  }
});

// Delete a gallery image from news/performance page
router.delete('/api/news/gallery', async (req, res) => {
  try {
    const { url } = req.body || {};

    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'URL is required' });
    }

    const portfolioData = readPortfolioData();

    if (!portfolioData.newsPage || !Array.isArray(portfolioData.newsPage.gallery)) {
      return res.status(404).json({ error: 'Gallery not found' });
    }

    // Remove from array
    const initialLength = portfolioData.newsPage.gallery.length;
    portfolioData.newsPage.gallery = portfolioData.newsPage.gallery.filter((imgUrl) => imgUrl !== url);

    if (portfolioData.newsPage.gallery.length === initialLength) {
      return res.status(404).json({ error: 'Image not found in gallery' });
    }

    // Delete file from disk if it's a local file
    if (url.startsWith('/news/gallery/')) {
      const filePath = path.join(publicDir(), url);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
          console.log(`✅ Deleted gallery image file: ${filePath}`);
        } catch (fileError) {
          console.warn(`⚠️ Could not delete file ${filePath}:`, fileError.message);
        }
      }
    }

    writePortfolioData(portfolioData);

    console.log(`✅ Removed image from news gallery: ${url}`);

    res.json({
      success: true,
      message: 'Image deleted successfully',
    });
  } catch (error) {
    console.error('Delete news gallery image error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Reorder gallery images for news/performance page
router.put('/api/news/gallery/reorder', async (req, res) => {
  try {
    const { imageUrl, newIndex } = req.body;

    if (!imageUrl || typeof imageUrl !== 'string' || newIndex === undefined) {
      return res.status(400).json({ error: 'imageUrl and newIndex are required' });
    }

    const portfolioData = readPortfolioData();

    if (!portfolioData.newsPage || !Array.isArray(portfolioData.newsPage.gallery)) {
      return res.status(404).json({ error: 'Gallery not found' });
    }

    const gallery = portfolioData.newsPage.gallery;
    const currentIndex = gallery.indexOf(imageUrl);

    if (currentIndex === -1) {
      return res.status(404).json({ error: 'Image not found in gallery' });
    }

    if (newIndex < 0 || newIndex >= gallery.length) {
      return res.status(400).json({ error: `newIndex must be between 0 and ${gallery.length - 1}` });
    }

    // Remove image from current position
    const [movedImage] = gallery.splice(currentIndex, 1);
    
    // Insert at new position
    gallery.splice(newIndex, 0, movedImage);

    writePortfolioData(portfolioData);

    console.log(`✅ Reordered gallery image from index ${currentIndex} to ${newIndex}`);

    res.json({
      success: true,
      gallery: gallery,
    });
  } catch (error) {
    console.error('Reorder news gallery image error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update gallery image title for news/performance page
router.put('/api/news/gallery/title', async (req, res) => {
  try {
    const { url, title, language } = req.body;

    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'url is required' });
    }
    if (!title && title !== '') {
      return res.status(400).json({ error: 'title is required' });
    }
    if (!language || !['en', 'es'].includes(language)) {
      return res.status(400).json({ error: 'language must be "en" or "es"' });
    }

    const portfolioData = readPortfolioData();

    if (!portfolioData.newsPage) {
      portfolioData.newsPage = {};
    }
    if (!portfolioData.newsPage.galleryTitles) {
      portfolioData.newsPage.galleryTitles = {};
    }

    // Initialize this URL's title object if needed
    if (!portfolioData.newsPage.galleryTitles[url]) {
      portfolioData.newsPage.galleryTitles[url] = { en: '', es: '' };
    }

    portfolioData.newsPage.galleryTitles[url][language] = title;

    writePortfolioData(portfolioData);

    console.log(`✅ Updated gallery title for ${url} [${language}]: "${title}"`);

    res.json({
      success: true,
      galleryTitles: portfolioData.newsPage.galleryTitles,
    });
  } catch (error) {
    console.error('Update gallery title error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Health check endpoint
router.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Server is running' });
});

// ---- Editor app: state, live events, settings, setup, publish ------------------------------

router.get('/api/app', (req, res) => {
  res.json({
    mode: ctx.mode,
    ready: isReady(),
    ...(ctx.hooks.getState ? ctx.hooks.getState() : {}),
  });
});

router.get('/api/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('event: hello\ndata: {}\n\n');
  eventClients.add(res);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    eventClients.delete(res);
  });
});

function requireSettings(res) {
  if (!ctx.settings) {
    res.status(501).json({ error: 'Settings are not available in this mode.' });
    return false;
  }
  return true;
}

router.get('/api/settings', (req, res) => {
  if (!requireSettings(res)) return;
  res.json({ ...ctx.settings.getPublic(), mode: ctx.mode, canExportClientConfig: Boolean(ctx.hooks.exportClientConfig) });
});

router.put('/api/settings', async (req, res) => {
  if (!requireSettings(res)) return;
  try {
    const { website, github, translation } = req.body || {};
    await ctx.settings.update({ website, github, translation: withProviderKeyRule(translation) });
    broadcast('settings-changed');
    res.json({ ...ctx.settings.getPublic(), mode: ctx.mode, canExportClientConfig: Boolean(ctx.hooks.exportClientConfig) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Merge unsaved form values over the stored translation settings (stored key used if none typed).
function translationConfigFrom(body) {
  const stored = ctx.settings?.get().translation || {};
  const draft = body || {};
  const sameProvider = !draft.provider || draft.provider === stored.provider;
  return {
    provider: draft.provider || stored.provider,
    baseUrl: draft.baseUrl ?? (sameProvider ? stored.baseUrl : ''),
    model: draft.model ?? (sameProvider ? stored.model : ''),
    apiKey: draft.apiKey || (sameProvider ? stored.apiKey : ''),
  };
}

// A saved key belongs to its provider: switching provider without a new key clears it.
function withProviderKeyRule(translation) {
  if (!translation || !translation.provider) return translation;
  const stored = ctx.settings.get().translation || {};
  if (translation.provider !== stored.provider && !translation.apiKey) return { ...translation, apiKey: '' };
  return translation;
}

router.post('/api/settings/test-translation', async (req, res) => {
  if (!requireSettings(res)) return;
  const cfg = translationConfigFrom(req.body?.translation);
  const sample = 'Escena de la obra. Dirección y dramaturgia.';
  try {
    const started = Date.now();
    const result = await translateText(sample, 'es', 'en', cfg);
    const { provider, model } = resolveTranslationConfig(cfg);
    res.json({ ok: true, sample, result, provider, model, ms: Date.now() - started });
  } catch (error) {
    res.json({ ok: false, error: error.message });
  }
});

router.post('/api/settings/models', async (req, res) => {
  if (!requireSettings(res)) return;
  try {
    res.json({ models: await listModels(translationConfigFrom(req.body?.translation)) });
  } catch (error) {
    res.json({ models: [], error: error.message });
  }
});

// Which version is the public website running? (Settings → Website → Check)
router.post('/api/settings/check-website', async (req, res) => {
  if (!requireSettings(res)) return;
  const url = req.body?.url || ctx.settings.get().website?.url;
  try {
    const version = await ctx.deploy.readLiveVersion(url);
    res.json({
      ok: true,
      version,
      note: version ? null : 'The website is reachable but does not report its version yet (it will after the next publish).',
    });
  } catch (error) {
    res.json({ ok: false, error: error.message });
  }
});

// Developer only: save the current settings (with secrets) as the defaults built into client installers.
router.post('/api/settings/export-client-config', async (req, res) => {
  if (!requireSettings(res)) return;
  if (!ctx.hooks.exportClientConfig) return res.status(501).json({ error: 'Not available in this app.' });
  try {
    const file = await ctx.hooks.exportClientConfig(ctx.settings.get());
    res.json({ ok: true, file });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// First run of the desktop app: save settings, then the host clones the repository.
router.post('/api/setup', async (req, res) => {
  if (!requireSettings(res)) return;
  if (!ctx.hooks.onSetup) return res.status(501).json({ error: 'Setup is only needed in the desktop app.' });
  try {
    const { website, github, translation } = req.body || {};
    await ctx.settings.update({ website, github, translation: withProviderKeyRule(translation) });
    await ctx.hooks.onSetup(ctx.settings.get());
    broadcast('data-changed');
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

function requirePublisher(res) {
  if (!ctx.publisher) {
    res.status(501).json({ error: 'Publishing is not available in this mode.' });
    return false;
  }
  return true;
}

router.get('/api/publish/status', async (req, res) => {
  if (!requirePublisher(res)) return;
  try {
    res.json(await ctx.publisher.status());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/publish', async (req, res) => {
  if (!requirePublisher(res)) return;
  try {
    broadcast('publish-started');
    const result = await ctx.publisher.publish({ message: req.body?.message });
    broadcast('data-changed'); // a merge may have brought in remote content
    broadcast('published', result);
    if (!result.nothingToPublish && result.commit) ctx.deploy.track(result.commit, result.version); // follows the website build
    res.json({ ok: true, ...result, siteUrl: ctx.settings?.get().website?.url || '' });
  } catch (error) {
    console.error('Publish failed:', error);
    broadcast('publish-failed', { error: error.message });
    res.status(400).json({ ok: false, error: error.message });
  }
});

router.post('/api/publish/discard', async (req, res) => {
  if (!requirePublisher(res)) return;
  try {
    const result = await ctx.publisher.discard();
    broadcast('data-changed');
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(400).json({ ok: false, error: error.message });
  }
});

router.get('/api/deploy', (req, res) => {
  res.json(ctx.deploy.getState());
});

router.post('/api/deploy/dismiss', (req, res) => {
  ctx.deploy.dismiss();
  res.json({ ok: true });
});

// ---- Server factory ---------------------------------------------------------------------

/**
 * Start the editor server.
 * @param {object} opts
 * @param {string} opts.repoRoot          website working tree (contains src/data and public/)
 * @param {string} [opts.staticDir]       built admin SPA to serve (desktop app); omitted in dev (Vite serves it)
 * @param {number} [opts.port=8082]       0 picks a free port
 * @param {string} [opts.host='localhost']
 * @param {'dev'|'desktop'} [opts.mode='dev']
 * @param {object} [opts.settings]        settings store (./settings.js)
 * @param {object} [opts.publisher]       publisher (./publish.js)
 * @param {object} [opts.hooks]           { getState(), onSetup(settings) }
 * @param {string[]} [opts.allowedOrigins=DEV_ORIGINS]  extra cross-origin callers (same origin is always allowed)
 * @returns {Promise<{ server: import('http').Server, port: number, url: string }>}
 */
export function createServer({
  repoRoot,
  staticDir,
  port = 8082,
  host = 'localhost',
  mode = 'dev',
  settings = null,
  publisher = null,
  hooks = {},
  allowedOrigins = DEV_ORIGINS,
}) {
  Object.assign(ctx, { repoRoot, mode, settings, publisher, hooks });
  ctx.deploy = createDeployTracker({
    getSiteUrl: () => ctx.settings?.get().website?.url || '',
    includes: (newer, older) => (ctx.publisher ? ctx.publisher.includes(newer, older) : Promise.resolve(null)),
    onChange: (state) => broadcast('deploy-status', state),
  });

  const app = express();
  app.disable('x-powered-by');

  // Only same-origin pages and known dev origins may call the API. Requests from any other
  // website open in a browser are refused outright (CORS alone would still let them write).
  const originAllowed = (req) => {
    const origin = req.headers.origin;
    if (!origin) return true;
    return origin === `http://${req.headers.host}` || allowedOrigins.includes(origin);
  };
  app.use((req, res, next) => {
    if (originAllowed(req)) return next();
    console.warn(`Blocked request from origin ${req.headers.origin}`);
    res.status(403).json({ error: 'Origin not allowed' });
  });
  app.use(
    cors((req, cb) =>
      cb(null, {
        origin: originAllowed(req),
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
        credentials: true,
      })
    )
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(router);

  if (staticDir) {
    app.use(express.static(staticDir, { index: false }));
    app.use(express.static(publicDir(), { index: false }));
    // SPA routes → index.html; missing files (anything with an extension) stay 404.
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || path.extname(req.path)) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // JSON errors (e.g. multer rejecting a non-image upload) instead of Express' HTML page.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('Request error:', err);
    res.status(err.status || 400).json({ error: err.message || 'Request failed' });
  });

  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const actualPort = server.address().port;
      const url = `http://${host}:${actualPort}`;
      console.log(`🚀 Portfolio editor server running on ${url} (repo: ${repoRoot})`);
      resolve({ server, port: actualPort, url });
    });
    server.on('error', reject);
  });
}
