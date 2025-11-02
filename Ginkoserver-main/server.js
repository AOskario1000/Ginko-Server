const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const session = require('express-session');
const bcrypt = require('bcrypt');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { Client } = require('exaroton');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(express.json({ limit: '50mb' }));
// IP-Tracking und Ban-Middleware
app.use((req, res, next) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || 
             req.connection.remoteAddress || 
             req.socket.remoteAddress;
  
  req.clientIP = ip;
  
  // Zugangspasswort-Routen erlauben (sonst kommt man nie rein)
  if (req.path === '/api/check-access' || req.path === '/api/verify-access') {
    return next();
  }
  
  // IP-Ban Check
  if (bannedIPs.includes(ip)) {
    console.log(`🚫 Gebannte IP versuchte Zugriff: ${ip}`);
    return res.status(403).json({ 
      success: false, 
      message: 'Zugriff verweigert',
      banned: true 
    });
  }
  
  // IP-Logging (nur neue IPs oder alle 10 Minuten updaten)
  const existingLog = ipAccessLog.find(log => log.ip === ip);
  const now = new Date().toISOString();
  
  if (!existingLog) {
    ipAccessLog.push({
      ip: ip,
      firstSeen: now,
      lastSeen: now,
      accessCount: 1,
      userAgent: req.headers['user-agent'] || 'Unknown'
    });
    console.log(`📍 Neue IP: ${ip}`);
    saveData();
  } else {
    const lastUpdate = new Date(existingLog.lastSeen);
    const timeDiff = Date.now() - lastUpdate.getTime();
    
    if (timeDiff > 10 * 60 * 1000) { // Alle 10 Minuten
      existingLog.lastSeen = now;
      existingLog.accessCount++;
      saveData();
    }
  }
  
  next();
});
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());
app.use(express.static('public'));

// Session-Konfiguration
const sessionMiddleware = session({
  secret: 'klasse6d-minecraft-secret-2025',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 Tage
    httpOnly: true,
    secure: false // für Entwicklung, in Produktion auf true setzen
  }
});

app.use(sessionMiddleware);

// Zugangspasswort
const ACCESS_PASSWORD = 'Gi';

// Middleware für Zugriffskontrolle
function requireAccessPassword(req, res, next) {
  // API-Routen für Zugangsprüfung erlauben
  if (req.path === '/api/check-access' || req.path === '/api/verify-access') {
    return next();
  }
  
  // Prüfen ob Zugang gewährt wurde
  if (!req.session.hasAccess) {
    return res.status(403).json({ success: false, message: 'Zugriff verweigert' });
  }
  
  next();
}

// Zugangs-Check Route
app.post('/api/verify-access', (req, res) => {
  const { password } = req.body;
  
  if (password === ACCESS_PASSWORD) {
    req.session.hasAccess = true;
    console.log('✅ Zugriff gewährt');
    res.json({ success: true });
  } else {
    console.log('❌ Falsches Zugangspasswort');
    res.status(401).json({ success: false, message: 'Falsches Passwort' });
  }
});

// Zugangs-Status prüfen
app.get('/api/check-access', (req, res) => {
  res.json({ hasAccess: !!req.session.hasAccess });
});

// Socket.io mit Sessions verbinden
io.use((socket, next) => {
  sessionMiddleware(socket.request, {}, next);
});

// Datenspeicherung (in Produktion Datenbank verwenden!)
let data = {
  users: [],
  clans: [],
  messages: [],
  news: [],
  serverRules: [
    "Respekt: Behandle alle Mitspieler freundlich und respektvoll",
    "Kein Griefing: Zerstöre nicht die Bauwerke anderer Spieler",
    "Kein Cheating: Verwende keine Hacks oder unfaire Mods",
    "Sprache: Verwende angemessene Sprache im Chat",
    "Teamwork: Hilf anderen Spielern und arbeite zusammen",
    "Bauplätze: Frage vor dem Bauen in der Nähe anderer",
    "Items teilen: Sei großzügig und teile Ressourcen",
    "Bei Problemen: Wende dich an einen Moderator"
  ],
  clanChats: {},
  serverSettings: {
    ip: 'klasse6d.minecraft-server.de',
    version: '1.20.4',
    mode: 'Survival & Creative',
    exarotonToken: '',
    exarotonServerId: ''
  }
};

// Admin-Account
const ADMIN_USERNAME = 'Admin';
const ADMIN_PASSWORD_HASH = bcrypt.hashSync('Klasse6d2025!', 10);

function loadData() {
  try {
    if (fs.existsSync('data.json')) {
      const fileData = fs.readFileSync('data.json', 'utf8');
      const loadedData = JSON.parse(fileData);
      data = {
        users: loadedData.users || [],
        clans: loadedData.clans || [],
        messages: loadedData.messages || [],
        news: loadedData.news || [],
        serverRules: loadedData.serverRules || data.serverRules,
        clanChats: loadedData.clanChats || {},
        serverSettings: loadedData.serverSettings || data.serverSettings
      };
      globalChatMessages = loadedData.globalChatMessages || [];
      gallery = loadedData.gallery || [];
      friendRequests = loadedData.friendRequests || [];
      directMessages = loadedData.directMessages || [];
      clanJoinRequests = loadedData.clanJoinRequests || [];
      bannedIPs = loadedData.bannedIPs || [];
      ipAccessLog = loadedData.ipAccessLog || [];
      console.log('✅ Daten erfolgreich geladen');
      console.log(`📊 Benutzer: ${data.users.length}, Clans: ${data.clans.length}`);
    }
  } catch (error) {
    console.error('❌ Fehler beim Laden der Daten:', error);
  }
}

// Daten speichern
function saveData() {
  try {
  const saveObj = {
      ...data,
      globalChatMessages,
      gallery,
      friendRequests,
      directMessages,
      clanJoinRequests,
      bannedIPs,
      ipAccessLog
    };
    fs.writeFileSync('data.json', JSON.stringify(saveObj, null, 2));
    console.log('💾 Daten gespeichert');
  } catch (error) {
    console.error('❌ Fehler beim Speichern:', error);
  }
}

// Multer für File-Uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = 'public/uploads';
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    
    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb('Fehler: Nur Bilder erlaubt!');
    }
  }
});

// ==================== ROUTEN ====================

// Alle API-Routen (außer Zugriffsprüfung) benötigen Zugangspasswort
app.use('/api', (req, res, next) => {
  if (req.path === '/check-access' || req.path === '/verify-access') {
    return next();
  }
  requireAccessPassword(req, res, next);
});

// Login
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ success: false, message: 'Benutzername und Passwort erforderlich' });
  }
  
  // Admin-Login
  if (username === ADMIN_USERNAME && await bcrypt.compare(password, ADMIN_PASSWORD_HASH)) {
    req.session.user = {
      username: ADMIN_USERNAME,
      isAdmin: true,
      minecraftName: 'ServerAdmin'
    };
    return res.json({
      success: true,
      user: req.session.user
    });
  }
  
  // Normaler User-Login
  const user = data.users.find(u => u.username === username);
  if (user && await bcrypt.compare(password, user.passwordHash)) {
    req.session.user = {
      username: user.username,
      isAdmin: false,
      minecraftName: user.minecraftName,
      clan: user.clan,
      profilePic: user.profilePic,
      skin: user.skin
    };
    return res.json({
      success: true,
      user: req.session.user
    });
  }
  
  res.status(401).json({ success: false, message: 'Falscher Benutzername oder Passwort' });
});

// Registrierung
app.post('/api/register', async (req, res) => {
  const { username, password, minecraftName, skin } = req.body;
  
  if (!username || !password || !minecraftName) {
    return res.status(400).json({ success: false, message: 'Alle Felder ausfüllen!' });
  }
  
  // Username-Validierung
  if (username.length < 3 || username.length > 20) {
    return res.status(400).json({ success: false, message: 'Benutzername muss zwischen 3 und 20 Zeichen lang sein' });
  }
  
  if (data.users.find(u => u.username === username) || username === ADMIN_USERNAME) {
    return res.status(400).json({ success: false, message: 'Benutzername bereits vergeben!' });
  }
  
  const passwordHash = await bcrypt.hash(password, 10);
  const newUser = {
    username,
    passwordHash,
    minecraftName,
    skin: skin || null,
    clan: null,
    joinDate: new Date().toISOString(),
    profilePic: null,
    description: '',
    favoriteBlock: ''
  };
  
  data.users.push(newUser);
  saveData();
  
  console.log(`✅ Neuer Benutzer registriert: ${username}`);
  res.json({ success: true, message: 'Registrierung erfolgreich!' });
});

// Logout
app.post('/api/logout', (req, res) => {
  const username = req.session.user ? req.session.user.username : 'Unbekannt';
  req.session.destroy((err) => {
    if (err) {
      console.error('Fehler beim Logout:', err);
      return res.status(500).json({ success: false, message: 'Logout fehlgeschlagen' });
    }
    console.log(`👋 User abgemeldet: ${username}`);
    res.json({ success: true });
  });
});

// Session-Check
app.get('/api/session', (req, res) => {
  if (req.session.user) {
    // Aktualisiere Clan-Info aus Datenbank
    if (!req.session.user.isAdmin) {
      const user = data.users.find(u => u.username === req.session.user.username);
      if (user) {
        req.session.user.clan = user.clan;
        req.session.user.profilePic = user.profilePic;
      }
    }
    res.json({ loggedIn: true, user: req.session.user });
  } else {
    res.json({ loggedIn: false });
  }
});

// Server-Daten abrufen
app.get('/api/data', (req, res) => {
  res.json({
    users: data.users.map(u => ({
      username: u.username,
      minecraftName: u.minecraftName,
      skin: u.skin,
      clan: u.clan,
      joinDate: u.joinDate,
      profilePic: u.profilePic,
      description: u.description,
      favoriteBlock: u.favoriteBlock
    })),
    clans: data.clans,
    news: data.news,
    serverRules: data.serverRules,
    serverSettings: data.serverSettings
  });
});

// Profil aktualisieren
app.post('/api/profile/update', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { description, favoriteBlock, profilePic } = req.body;
  const user = data.users.find(u => u.username === req.session.user.username);
  
  if (user) {
    if (description !== undefined) user.description = description;
    if (favoriteBlock !== undefined) user.favoriteBlock = favoriteBlock;
    if (profilePic !== undefined) user.profilePic = profilePic;
    
    saveData();
    console.log(`📝 Profil aktualisiert: ${user.username}`);
    res.json({ success: true });
  } else {
    res.status(404).json({ success: false, message: 'User nicht gefunden' });
  }
});

// Account löschen
app.delete('/api/account', (req, res) => {
  if (!req.session.user || req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Nicht erlaubt' });
  }
  
  const username = req.session.user.username;
  
  // Aus Clan entfernen
  const user = data.users.find(u => u.username === username);
  if (user && user.clan) {
    const clan = data.clans.find(c => c.name === user.clan);
    if (clan) {
      clan.members = clan.members.filter(m => m !== username);
      if (clan.leader === username && clan.members.length > 0) {
        clan.leader = clan.members[0];
      } else if (clan.members.length === 0) {
        data.clans = data.clans.filter(c => c.name !== user.clan);
        delete data.clanChats[user.clan];
      }
    }
  }
  
  data.users = data.users.filter(u => u.username !== username);
  saveData();
  
  console.log(`🗑️ Account gelöscht: ${username}`);
  
  req.session.destroy();
  res.json({ success: true });
});

// Clan erstellen
app.post('/api/clan/create', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { name, description } = req.body;
  
  if (!name || !description) {
    return res.status(400).json({ success: false, message: 'Name und Beschreibung erforderlich' });
  }
  
  const user = data.users.find(u => u.username === req.session.user.username);
  
  if (user && user.clan) {
    return res.status(400).json({ success: false, message: 'Bereits in einem Clan' });
  }
  
  if (data.clans.find(c => c.name === name)) {
    return res.status(400).json({ success: false, message: 'Clan-Name bereits vergeben' });
  }
  
  const newClan = {
    name,
    description,
    leader: req.session.user.username,
    members: [req.session.user.username],
    createdAt: new Date().toISOString()
  };
  
  data.clans.push(newClan);
  if (user) {
    user.clan = name;
    req.session.user.clan = name;
  }
  data.clanChats[name] = [];
  saveData();
  
  console.log(`🏰 Neuer Clan erstellt: ${name} von ${req.session.user.username}`);
  res.json({ success: true, clan: newClan });
});

// Clan-Beitrittsanfrage senden
app.post('/api/clan/join', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { clanName } = req.body;
  const user = data.users.find(u => u.username === req.session.user.username);
  const clan = data.clans.find(c => c.name === clanName);
  
  if (!clan) {
    return res.status(404).json({ success: false, message: 'Clan nicht gefunden' });
  }
  
  if (user && user.clan) {
    return res.status(400).json({ success: false, message: 'Bereits in einem Clan' });
  }
  
  // Prüfen ob Anfrage bereits existiert
  const existingRequest = clanJoinRequests.find(
    r => r.username === req.session.user.username && r.clanName === clanName
  );
  
  if (existingRequest) {
    return res.status(400).json({ success: false, message: 'Anfrage bereits gesendet' });
  }
  
  clanJoinRequests.push({
    id: Date.now(),
    username: req.session.user.username,
    clanName: clanName,
    timestamp: new Date().toISOString()
  });
  
  saveData();
  
  console.log(`📝 Clan-Beitrittsanfrage: ${req.session.user.username} → ${clanName}`);
  res.json({ success: true, message: 'Beitrittsanfrage gesendet!' });
});

// Clan-Beitrittsanfragen abrufen (für Leader)
app.get('/api/clan/requests/:clanName', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { clanName } = req.params;
  const clan = data.clans.find(c => c.name === clanName);
  
  if (!clan) {
    return res.status(404).json({ success: false, message: 'Clan nicht gefunden' });
  }
  
  if (clan.leader !== req.session.user.username) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const requests = clanJoinRequests.filter(r => r.clanName === clanName);
  res.json({ requests });
});

// Clan-Beitrittsanfrage akzeptieren
app.post('/api/clan/accept-request', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { requestId } = req.body;
  const request = clanJoinRequests.find(r => r.id === requestId);
  
  if (!request) {
    return res.status(404).json({ success: false, message: 'Anfrage nicht gefunden' });
  }
  
  const clan = data.clans.find(c => c.name === request.clanName);
  
  if (!clan) {
    return res.status(404).json({ success: false, message: 'Clan nicht gefunden' });
  }
  
  if (clan.leader !== req.session.user.username) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const user = data.users.find(u => u.username === request.username);
  
  if (!user) {
    return res.status(404).json({ success: false, message: 'Benutzer nicht gefunden' });
  }
  
  // User zum Clan hinzufügen
  clan.members.push(request.username);
  user.clan = request.clanName;
  
  // Anfrage entfernen
  clanJoinRequests = clanJoinRequests.filter(r => r.id !== requestId);
  
  saveData();
  
  console.log(`✅ ${request.username} wurde in Clan ${request.clanName} aufgenommen`);
  res.json({ success: true });
});

// Clan-Beitrittsanfrage ablehnen
app.post('/api/clan/decline-request', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { requestId } = req.body;
  const request = clanJoinRequests.find(r => r.id === requestId);
  
  if (!request) {
    return res.status(404).json({ success: false, message: 'Anfrage nicht gefunden' });
  }
  
  const clan = data.clans.find(c => c.name === request.clanName);
  
  if (!clan || clan.leader !== req.session.user.username) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  clanJoinRequests = clanJoinRequests.filter(r => r.id !== requestId);
  saveData();
  
  console.log(`❌ Clan-Beitrittsanfrage abgelehnt: ${request.username} → ${request.clanName}`);
  res.json({ success: true });
});

// Clan verlassen
app.post('/api/clan/leave', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const user = data.users.find(u => u.username === req.session.user.username);
  if (!user || !user.clan) {
    return res.status(400).json({ success: false, message: 'Nicht in einem Clan' });
  }
  
  const clanName = user.clan;
  const clan = data.clans.find(c => c.name === clanName);
  
  if (clan) {
    clan.members = clan.members.filter(m => m !== req.session.user.username);
    
    if (clan.leader === req.session.user.username && clan.members.length > 0) {
      clan.leader = clan.members[0];
      console.log(`👑 Neuer Clan-Leader: ${clan.leader}`);
    } else if (clan.members.length === 0) {
      data.clans = data.clans.filter(c => c.name !== clanName);
      delete data.clanChats[clanName];
      console.log(`🗑️ Clan gelöscht (keine Mitglieder): ${clanName}`);
    }
  }
  
  user.clan = null;
  req.session.user.clan = null;
  saveData();
  
  console.log(`👋 ${req.session.user.username} hat Clan verlassen: ${clanName}`);
  res.json({ success: true });
});

// Clan bearbeiten
app.post('/api/clan/edit', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { clanName, description } = req.body;
  const clan = data.clans.find(c => c.name === clanName);
  
  if (!clan) {
    return res.status(404).json({ success: false, message: 'Clan nicht gefunden' });
  }
  
  if (clan.leader !== req.session.user.username) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  clan.description = description;
  saveData();
  
  console.log(`📝 Clan bearbeitet: ${clanName}`);
  res.json({ success: true });
});

// Clan löschen
app.delete('/api/clan/:clanName', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { clanName } = req.params;
  const clan = data.clans.find(c => c.name === clanName);
  
  if (!clan) {
    return res.status(404).json({ success: false, message: 'Clan nicht gefunden' });
  }
  
  if (clan.leader !== req.session.user.username) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  // Alle Mitglieder aus Clan entfernen
  data.users.forEach(user => {
    if (user.clan === clanName) user.clan = null;
  });
  
  data.clans = data.clans.filter(c => c.name !== clanName);
  delete data.clanChats[clanName];
  saveData();
  
  console.log(`🗑️ Clan gelöscht: ${clanName}`);
  res.json({ success: true });
});

// Globaler Chat
let globalChatMessages = [];

let gallery = [];
let friendRequests = [];
let directMessages = [];
let clanJoinRequests = [];
let bannedIPs = [];
let ipAccessLog = [];

// Kontakt-Nachricht
app.post('/api/contact', (req, res) => {
  const { name, minecraftName, subject, message } = req.body;
  
  if (!name || !subject || !message) {
    return res.status(400).json({ success: false, message: 'Felder ausfüllen!' });
  }
  
  data.messages.push({
    name,
    minecraftName: minecraftName || '',
    subject,
    message,
    timestamp: new Date().toISOString()
  });
  
  saveData();
  console.log(`📨 Neue Kontaktnachricht von: ${name}`);
  res.json({ success: true });
});

// Admin: Nachrichten abrufen
app.get('/api/admin/messages', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  res.json({ messages: data.messages });
});

// Admin: Nachricht löschen
app.delete('/api/admin/messages/:index', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const index = parseInt(req.params.index);
  if (index >= 0 && index < data.messages.length) {
    data.messages.splice(index, 1);
    saveData();
    res.json({ success: true });
  } else {
    res.status(404).json({ success: false, message: 'Nachricht nicht gefunden' });
  }
});

// Admin: News posten
app.post('/api/admin/news', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { title, content } = req.body;
  
  if (!title || !content) {
    return res.status(400).json({ success: false, message: 'Titel und Inhalt erforderlich' });
  }
  
  data.news.unshift({
    id: Date.now(),
    title,
    content,
    timestamp: new Date().toISOString(),
    author: req.session.user.username
  });
  
  saveData();
  console.log(`📰 Neue News gepostet: ${title}`);
  res.json({ success: true });
});

// Admin: News löschen
app.delete('/api/admin/news', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  data.news = [];
  saveData();
  
  console.log('🗑️ Alle News gelöscht');
  res.json({ success: true });
});

// Admin: Regeln aktualisieren
app.post('/api/admin/rules', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { rules } = req.body;
  
  if (!Array.isArray(rules)) {
    return res.status(400).json({ success: false, message: 'Regeln müssen ein Array sein' });
  }
  
  data.serverRules = rules;
  saveData();
  
  console.log('📜 Regeln aktualisiert');
  res.json({ success: true });
});

// API Route für globalen Chat
// Freunde-System Routes
app.post('/api/friends/request', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { targetUsername } = req.body;
  
  if (!targetUsername) {
    return res.status(400).json({ success: false, message: 'Username erforderlich' });
  }
  
  if (targetUsername === req.session.user.username) {
    return res.status(400).json({ success: false, message: 'Du kannst dich nicht selbst hinzufügen' });
  }
  
  const targetUser = data.users.find(u => u.username === targetUsername);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'Benutzer nicht gefunden' });
  }
  
  const currentUser = data.users.find(u => u.username === req.session.user.username);
  
  // Prüfen ob bereits Freunde
  if (currentUser.friends && currentUser.friends.includes(targetUsername)) {
    return res.status(400).json({ success: false, message: 'Bereits befreundet' });
  }
  
  // Prüfen ob Anfrage bereits existiert
  const existingRequest = friendRequests.find(
    fr => fr.from === req.session.user.username && fr.to === targetUsername
  );
  
  if (existingRequest) {
    return res.status(400).json({ success: false, message: 'Anfrage bereits gesendet' });
  }
  
  friendRequests.push({
    id: Date.now(),
    from: req.session.user.username,
    to: targetUsername,
    timestamp: new Date().toISOString()
  });
  
  saveData();
  console.log(`👥 Freundschaftsanfrage: ${req.session.user.username} → ${targetUsername}`);
  res.json({ success: true });
});

app.get('/api/friends/requests', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const incoming = friendRequests.filter(fr => fr.to === req.session.user.username);
  const outgoing = friendRequests.filter(fr => fr.from === req.session.user.username);
  
  res.json({ incoming, outgoing });
});

app.post('/api/friends/accept', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { requestId } = req.body;
  const request = friendRequests.find(fr => fr.id === requestId && fr.to === req.session.user.username);
  
  if (!request) {
    return res.status(404).json({ success: false, message: 'Anfrage nicht gefunden' });
  }
  
  // Freunde hinzufügen
  const user1 = data.users.find(u => u.username === req.session.user.username);
  const user2 = data.users.find(u => u.username === request.from);
  
  if (!user1.friends) user1.friends = [];
  if (!user2.friends) user2.friends = [];
  
  user1.friends.push(request.from);
  user2.friends.push(req.session.user.username);
  
  // Anfrage entfernen
  friendRequests = friendRequests.filter(fr => fr.id !== requestId);
  
  saveData();
  console.log(`✅ Freundschaft akzeptiert: ${req.session.user.username} ↔ ${request.from}`);
  res.json({ success: true });
});

app.post('/api/friends/decline', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { requestId } = req.body;
  const request = friendRequests.find(fr => fr.id === requestId && fr.to === req.session.user.username);
  
  if (!request) {
    return res.status(404).json({ success: false, message: 'Anfrage nicht gefunden' });
  }
  
  friendRequests = friendRequests.filter(fr => fr.id !== requestId);
  saveData();
  
  console.log(`❌ Freundschaftsanfrage abgelehnt: ${request.from} → ${req.session.user.username}`);
  res.json({ success: true });
});

app.delete('/api/friends/:username', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const friendUsername = req.params.username;
  const currentUser = data.users.find(u => u.username === req.session.user.username);
  const friendUser = data.users.find(u => u.username === friendUsername);
  
  if (!currentUser || !friendUser) {
    return res.status(404).json({ success: false, message: 'Benutzer nicht gefunden' });
  }
  
  // Freundschaft entfernen
  if (currentUser.friends) {
    currentUser.friends = currentUser.friends.filter(f => f !== friendUsername);
  }
  if (friendUser.friends) {
    friendUser.friends = friendUser.friends.filter(f => f !== req.session.user.username);
  }
  
  saveData();
  console.log(`💔 Freundschaft beendet: ${req.session.user.username} ↔ ${friendUsername}`);
  res.json({ success: true });
});

app.get('/api/friends', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const currentUser = data.users.find(u => u.username === req.session.user.username);
  const friends = currentUser.friends || [];
  
  res.json({ friends });
});

// Direktnachrichten Routes
app.get('/api/messages/:username', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const otherUsername = req.params.username;
  const currentUsername = req.session.user.username;
  
  // Nachrichten zwischen beiden Usern
  const messages = directMessages.filter(
    msg => (msg.from === currentUsername && msg.to === otherUsername) ||
           (msg.from === otherUsername && msg.to === currentUsername)
  ).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  
  res.json({ messages });
});

app.post('/api/messages/send', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { to, message } = req.body;
  
  if (!to || !message) {
    return res.status(400).json({ success: false, message: 'Empfänger und Nachricht erforderlich' });
  }
  
  // Prüfen ob befreundet
  const currentUser = data.users.find(u => u.username === req.session.user.username);
  if (!currentUser.friends || !currentUser.friends.includes(to)) {
    return res.status(403).json({ success: false, message: 'Nur Freunde können Nachrichten senden' });
  }
  
  const newMessage = {
    id: Date.now(),
    from: req.session.user.username,
    to: to,
    message: message.trim().substring(0, 1000),
    timestamp: new Date().toISOString(),
    read: false
  };
  
  directMessages.push(newMessage);
  saveData();
  
  // Socket.io Benachrichtigung
  io.emit('new_dm', newMessage);
  
  console.log(`💌 DM: ${req.session.user.username} → ${to}`);
  res.json({ success: true, message: newMessage });
});

app.post('/api/messages/mark-read', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { from } = req.body;
  
  directMessages.forEach(msg => {
    if (msg.from === from && msg.to === req.session.user.username) {
      msg.read = true;
    }
  });
  
  saveData();
  res.json({ success: true });
});

app.get('/api/messages/unread', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const unreadCount = directMessages.filter(
    msg => msg.to === req.session.user.username && !msg.read
  ).length;
  
  res.json({ unreadCount });
});
// Galerie Routes
app.get('/api/gallery', (req, res) => {
  res.json({ gallery: gallery });
});

app.post('/api/gallery', upload.single('image'), (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const { title, description } = req.body;
  
  if (!title || !req.file) {
    return res.status(400).json({ success: false, message: 'Titel und Bild erforderlich' });
  }
  
  const galleryItem = {
    id: Date.now(),
    username: req.session.user.username,
    title,
    description: description || '',
    image: `/uploads/${req.file.filename}`,
    timestamp: new Date().toISOString()
  };
  
  gallery.unshift(galleryItem);
  saveData();
  
  console.log(`📸 Neues Galerie-Bild von ${req.session.user.username}: ${title}`);
  res.json({ success: true, item: galleryItem });
});

app.delete('/api/gallery/:id', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ success: false, message: 'Nicht angemeldet' });
  }
  
  const id = parseInt(req.params.id);
  const item = gallery.find(g => g.id === id);
  
  if (!item) {
    return res.status(404).json({ success: false, message: 'Bild nicht gefunden' });
  }
  
  // Nur eigene Bilder oder Admin kann löschen
  if (item.username !== req.session.user.username && !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  // Datei löschen
  const filePath = path.join(__dirname, 'public', item.image);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  
  gallery = gallery.filter(g => g.id !== id);
  saveData();
  
  console.log(`🗑️ Galerie-Bild gelöscht: ${id}`);
  res.json({ success: true });
});
app.get('/api/global-chat', (req, res) => {
  res.json({ messages: globalChatMessages.slice(-100) }); // Nur letzte 100 Nachrichten
});

// Admin: Server-Einstellungen
app.post('/api/admin/settings', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { ip, version, mode, exarotonToken, exarotonServerId } = req.body;
  
  if (!ip || !version || !mode) {
    return res.status(400).json({ success: false, message: 'Alle Felder erforderlich' });
  }
  
  data.serverSettings = { 
    ip, 
    version, 
    mode,
    exarotonToken: exarotonToken || data.serverSettings.exarotonToken || '',
    exarotonServerId: exarotonServerId || data.serverSettings.exarotonServerId || ''
  };
  saveData();
  
  console.log('⚙️ Server-Einstellungen aktualisiert');
  res.json({ success: true });
});

// IP-Ban Management Routes
app.get('/api/admin/ip-log', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  // Sortiere nach letztem Zugriff
  const sortedLog = [...ipAccessLog].sort((a, b) => 
    new Date(b.lastSeen) - new Date(a.lastSeen)
  );
  
  res.json({ 
    ipLog: sortedLog,
    bannedIPs: bannedIPs
  });
});

app.post('/api/admin/ban-ip', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { ip, banInMinecraft } = req.body;
  
  if (!ip) {
    return res.status(400).json({ success: false, message: 'IP-Adresse erforderlich' });
  }
  
  // Admin kann sich nicht selbst bannen
  if (ip === req.clientIP) {
    return res.status(400).json({ success: false, message: 'Du kannst dich nicht selbst bannen!' });
  }
  
  if (bannedIPs.includes(ip)) {
    return res.status(400).json({ success: false, message: 'IP bereits gebannt' });
  }
  
  bannedIPs.push(ip);
  saveData();
  
  console.log(`🚫 IP gebannt: ${ip} von Admin: ${req.session.user.username}`);
  
// Auch in Minecraft bannen
  let minecraftBanSuccess = false;
  let minecraftBanError = null;
  
  if (banInMinecraft) {
    try {
      const { exarotonToken, exarotonServerId } = data.serverSettings;
      
      if (!exarotonToken || !exarotonServerId) {
        minecraftBanError = 'Exaroton nicht konfiguriert';
      } else {
        const client = new Client(exarotonToken);
        const server = client.server(exarotonServerId);
        await server.get();
        
        console.log(`🔍 Server Status: ${server.status}`);
        
        // Nur wenn Server online ist (Status 1)
        if (server.status === 1) {
          // Mehrere Versuche mit verschiedenen Befehls-Formaten
          const command = `ban-ip ${ip} Gebannt_via_Website`;
          console.log(`📤 Sende Befehl: ${command}`);
          
          await server.executeCommand(command);
          
          minecraftBanSuccess = true;
          console.log(`✅ Minecraft-Ban Befehl gesendet für: ${ip}`);
          
          // Kurz warten und dann prüfen ob es funktioniert hat
          setTimeout(async () => {
            try {
              await server.executeCommand('banlist ips');
              console.log('✅ Ban-Liste aktualisiert');
            } catch (e) {
              console.log('⚠️ Konnte Ban-Liste nicht aktualisieren:', e.message);
            }
          }, 2000);
          
        } else {
          minecraftBanError = `Server ist ${getStatusText(server.status)} (Status: ${server.status})`;
          console.log(`❌ ${minecraftBanError}`);
        }
      }
    } catch (error) {
      console.error('❌ Fehler beim Minecraft-Ban:', error);
      minecraftBanError = error.message;
    }
  }

  res.json({ 
    success: true, 
    message: 'IP wurde gebannt',
    minecraftBan: {
      attempted: banInMinecraft,
      success: minecraftBanSuccess,
      error: minecraftBanError
    }
  });
});

// Debug: Teste Minecraft-Command
app.post('/api/debug/test-command', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { command } = req.body;
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.json({ success: false, message: 'Exaroton nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.get();
    
    console.log(`🔍 Server Status: ${server.status} (${getStatusText(server.status)})`);
    console.log(`📤 Teste Befehl: ${command}`);
    
    if (server.status !== 1) {
      return res.json({ 
        success: false, 
        message: `Server ist ${getStatusText(server.status)}`,
        status: server.status
      });
    }
    
    const result = await server.executeCommand(command);
    console.log(`✅ Befehl ausgeführt:`, result);
    
    // Warte und hole Logs
    setTimeout(async () => {
      try {
        const logs = await server.getLogs();
        console.log('📋 Logs nach Befehl:', logs.content?.slice(-500));
      } catch (e) {
        console.log('⚠️ Konnte Logs nicht abrufen');
      }
    }, 2000);
    
    res.json({ 
      success: true, 
      message: 'Befehl gesendet',
      result: result
    });
    
  } catch (error) {
    console.error('❌ Fehler:', error);
    res.json({ success: false, message: error.message, error: error.toString() });
  }
});

app.post('/api/admin/unban-ip', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  const { ip, unbanInMinecraft } = req.body;
  
  if (!ip) {
    return res.status(400).json({ success: false, message: 'IP-Adresse erforderlich' });
  }
  
  if (!bannedIPs.includes(ip)) {
    return res.status(400).json({ success: false, message: 'IP ist nicht gebannt' });
  }
  
  bannedIPs = bannedIPs.filter(bannedIP => bannedIP !== ip);
  saveData();
  
  console.log(`✅ IP entbannt: ${ip} von Admin: ${req.session.user.username}`);
  
  // Auch in Minecraft entbannen
  let minecraftUnbanSuccess = false;
  let minecraftUnbanError = null;
  
  if (unbanInMinecraft) {
    try {
      const { exarotonToken, exarotonServerId } = data.serverSettings;
      
      if (exarotonToken && exarotonServerId) {
        const client = new Client(exarotonToken);
        const server = client.server(exarotonServerId);
        await server.get();
        
        // Nur wenn Server online ist
        if (server.status === 1) {
          await server.executeCommand(`pardon-ip ${ip}`);
          minecraftUnbanSuccess = true;
          console.log(`⚔️ IP auch in Minecraft entbannt: ${ip}`);
        } else {
          minecraftUnbanError = 'Server ist offline';
        }
      } else {
        minecraftUnbanError = 'Exaroton nicht konfiguriert';
      }
    } catch (error) {
      console.error('Fehler beim Minecraft-Unban:', error);
      minecraftUnbanError = error.message;
    }
  }
  
  res.json({ 
    success: true, 
    message: 'IP wurde entbannt',
    minecraftUnban: {
      attempted: unbanInMinecraft,
      success: minecraftUnbanSuccess,
      error: minecraftUnbanError
    }
  });
});

// Minecraft Ban-Liste abrufen
app.get('/api/minecraft/bans', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.json({ success: false, message: 'Exaroton nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.get();
    
    if (server.status !== 1) {
      return res.json({ success: false, message: 'Server ist offline' });
    }
    
    // Ban-Liste abrufen
    await server.executeCommand('banlist ips');
    
    // Warte kurz und hole dann die Logs
    setTimeout(async () => {
      try {
        const logs = await server.getLogs();
        // Extrahiere IPs aus den Logs (nach "There are X bans:")
        const logContent = logs.content || '';
        
        res.json({ 
          success: true,
          logs: logContent
        });
      } catch (error) {
        res.json({ success: false, message: error.message });
      }
    }, 1000);
    
  } catch (error) {
    console.error('Fehler beim Abrufen der Minecraft-Bans:', error);
    res.json({ success: false, message: error.message });
  }
});

app.delete('/api/admin/clear-ip-log', (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  ipAccessLog = [];
  saveData();
  
  console.log(`🗑️ IP-Log gelöscht von Admin: ${req.session.user.username}`);
  res.json({ success: true, message: 'IP-Log wurde gelöscht' });
});

// Exaroton Server-Status
app.get('/api/server/status', async (req, res) => {
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.json({ 
        configured: false,
        status: 'offline',
        message: 'Server nicht konfiguriert'
      });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.get();
    
    res.json({
      configured: true,
      status: server.status,
      statusText: getStatusText(server.status),
      motd: server.motd,
      players: {
        online: server.players?.online || 0,
        max: server.players?.max || 0,
        list: server.players?.list || []
      },
      host: server.host,
      port: server.port,
      software: server.software?.name || 'Minecraft',
      version: server.software?.version || 'Unknown'
    });
  } catch (error) {
    console.error('Fehler beim Abrufen des Server-Status:', error);
    res.json({
      configured: true,
      status: 'error',
      statusText: 'Fehler',
      message: error.message
    });
  }
});

// Exaroton Server starten
app.post('/api/server/start', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.status(400).json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.start();
    
    console.log('🚀 Server wird gestartet...');
    res.json({ success: true, message: 'Server wird gestartet...' });
  } catch (error) {
    console.error('Fehler beim Starten:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exaroton Server stoppen
app.post('/api/server/stop', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.status(400).json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.stop();
    
    console.log('🛑 Server wird gestoppt...');
    res.json({ success: true, message: 'Server wird gestoppt...' });
  } catch (error) {
    console.error('Fehler beim Stoppen:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exaroton Server neustarten
app.post('/api/server/restart', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.status(400).json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    await server.restart();
    
    console.log('🔄 Server wird neugestartet...');
    res.json({ success: true, message: 'Server wird neugestartet...' });
  } catch (error) {
    console.error('Fehler beim Neustarten:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exaroton Konsole abrufen
app.get('/api/server/console', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.status(400).json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    
    // Logs abrufen
    const logs = await server.getLogs();
    
    res.json({ 
      success: true, 
      logs: logs.content || '',
      cached: logs.cached || false
    });
  } catch (error) {
    console.error('Fehler beim Abrufen der Konsole:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exaroton Konsolen-Befehl senden
app.post('/api/server/command', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    const { command } = req.body;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.status(400).json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    if (!command) {
      return res.status(400).json({ success: false, message: 'Befehl erforderlich' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    
    await server.executeCommand(command);
    
    console.log(`📝 Console Command von ${req.session.user.username}: ${command}`);
    res.json({ success: true, message: 'Befehl gesendet' });
  } catch (error) {
    console.error('Fehler beim Senden des Befehls:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exaroton Server-Logs als Stream (WebSocket würde besser funktionieren, aber für Einfachheit: Polling)
app.get('/api/server/logs-stream', async (req, res) => {
  if (!req.session.user || !req.session.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Keine Berechtigung' });
  }
  
  try {
    const { exarotonToken, exarotonServerId } = data.serverSettings;
    
    if (!exarotonToken || !exarotonServerId) {
      return res.json({ success: false, message: 'Server nicht konfiguriert' });
    }
    
    const client = new Client(exarotonToken);
    const server = client.server(exarotonServerId);
    
    // Log-Stream subscriben
    const stream = await server.shareLog();
    
    res.json({ 
      success: true,
      url: stream.url || null
    });
  } catch (error) {
    console.error('Fehler beim Log-Stream:', error);
    res.json({ success: false, message: error.message });
  }
});

// Hilfsfunktion für Status-Text
function getStatusText(status) {
  const statusMap = {
    0: 'Offline',
    1: 'Online',
    2: 'Startet...',
    3: 'Stoppt...',
    4: 'Neustart...',
    5: 'Speichert...',
    6: 'Lädt...',
    7: 'Crashed',
    8: 'Wartung',
    10: 'Unbekannt'
  };
  return statusMap[status] || 'Unbekannt';
}

// ==================== SOCKET.IO (ECHTZEIT-CHAT) ====================

const connectedUsers = new Map();

io.on('connection', (socket) => {
  console.log('🔌 User verbunden:', socket.id);
  
  const session = socket.request.session;
  
  // User authentifizieren
  socket.on('authenticate', () => {
    if (session.user) {
      connectedUsers.set(socket.id, session.user.username);
      socket.emit('authenticated', { user: session.user });
      console.log('✅ User authentifiziert:', session.user.username);
      
      // Online-Status broadcasten
      io.emit('user_online', { username: session.user.username });
    } else {
      socket.emit('not_authenticated');
    }
  });
  
  // Clan-Chat beitreten
  socket.on('join_clan_chat', (clanName) => {
    if (!session.user || !clanName) {
      console.log('❌ Clan-Chat Join fehlgeschlagen: Keine Session oder Clan-Name');
      return;
    }
    
    // Prüfen ob User Mitglied ist
    const user = data.users.find(u => u.username === session.user.username);
    if (!user || user.clan !== clanName) {
      console.log(`❌ ${session.user.username} ist nicht Mitglied von ${clanName}`);
      socket.emit('clan_access_denied');
      return;
    }
    
    socket.join(`clan_${clanName}`);
    
    // Chat-Historie senden
    const chatHistory = data.clanChats[clanName] || [];
    socket.emit('chat_history', chatHistory);
    
    console.log(`💬 ${session.user.username} ist Clan-Chat beigetreten: ${clanName}`);
  });
  
  // Chat-Nachricht senden
  socket.on('send_message', ({ clanName, message }) => {
    if (!session.user || !clanName || !message) {
      console.log('❌ Nachricht senden fehlgeschlagen: Fehlende Daten');
      return;
    }
    
    // Prüfen ob User Mitglied ist
    const user = data.users.find(u => u.username === session.user.username);
    if (!user || user.clan !== clanName) {
      console.log(`❌ ${session.user.username} darf nicht in ${clanName} schreiben`);
      return;
    }
    
    const chatMessage = {
      username: session.user.username,
      message: message.trim().substring(0, 500), // Max 500 Zeichen
      timestamp: new Date().toISOString()
    };
    
    if (!data.clanChats[clanName]) {
      data.clanChats[clanName] = [];
    }
    
    data.clanChats[clanName].push(chatMessage);
    
    // Nur letzte 100 Nachrichten behalten
    if (data.clanChats[clanName].length > 100) {
      data.clanChats[clanName] = data.clanChats[clanName].slice(-100);
    }
    
    saveData();
    
    // An alle im Clan-Chat senden
    io.to(`clan_${clanName}`).emit('new_message', chatMessage);
    
    console.log(`💬 ${session.user.username} in ${clanName}: ${message.substring(0, 50)}...`);
  });
  
  // Globaler Chat beitreten
  socket.on('join_global_chat', () => {
    if (!session.user) {
      console.log('❌ Global-Chat Join fehlgeschlagen: Keine Session');
      return;
    }
    
    socket.join('global_chat');
    
    // Chat-Historie senden (letzte 100 Nachrichten)
    socket.emit('global_chat_history', globalChatMessages.slice(-100));
    
    console.log(`💬 ${session.user.username} ist Global-Chat beigetreten`);
  });
  
  // Globale Chat-Nachricht senden
  socket.on('send_global_message', ({ message }) => {
    if (!session.user || !message) {
      console.log('❌ Global-Nachricht senden fehlgeschlagen: Fehlende Daten');
      return;
    }
    
    const chatMessage = {
      username: session.user.username,
      message: message.trim().substring(0, 500), // Max 500 Zeichen
      timestamp: new Date().toISOString()
    };
    
    globalChatMessages.push(chatMessage);
    
    // Nur letzte 100 Nachrichten behalten
    if (globalChatMessages.length > 100) {
      globalChatMessages = globalChatMessages.slice(-100);
    }
    
    saveData();
    
    // An alle im Global-Chat senden
    io.to('global_chat').emit('new_global_message', chatMessage);
    
    console.log(`💬 ${session.user.username} im Global-Chat: ${message.substring(0, 50)}...`);
  });

  // Online-User-Liste
  socket.on('get_online_users', () => {
    const onlineUsers = Array.from(connectedUsers.values());
    socket.emit('online_users', onlineUsers);
  });
  
  // DM-Benachrichtigungen
  socket.on('subscribe_dms', () => {
    if (session.user) {
      socket.join(`dm_${session.user.username}`);
    }
  });

  // Disconnected
  socket.on('disconnect', () => {
    const username = connectedUsers.get(socket.id);
    if (username) {
      console.log('👋 User getrennt:', username);
      connectedUsers.delete(socket.id);
      io.emit('user_offline', { username });
    }
  });
});

// ==================== SERVER STARTEN ====================

loadData();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════╗
║   🎮 KLASSE 6D MINECRAFT SERVER 🎮   ║
╠═══════════════════════════════════════╣
║  Server läuft auf Port ${PORT}         ║
║  http://localhost:${PORT}              ║
╚═══════════════════════════════════════╝
  `);
});

// IP-Log automatisch bereinigen (älter als 90 Tage)
function cleanOldIPLogs() {
  const ninetyDaysAgo = Date.now() - (90 * 24 * 60 * 60 * 1000);
  const originalLength = ipAccessLog.length;
  
  ipAccessLog = ipAccessLog.filter(log => {
    const logDate = new Date(log.lastSeen).getTime();
    return logDate > ninetyDaysAgo;
  });
  
  if (ipAccessLog.length < originalLength) {
    console.log(`🗑️ ${originalLength - ipAccessLog.length} alte IP-Logs gelöscht (älter als 90 Tage)`);
    saveData();
  }
}

// IP-Log täglich um 3 Uhr morgens bereinigen
setInterval(() => {
  const now = new Date();
  if (now.getHours() === 3 && now.getMinutes() === 0) {
    cleanOldIPLogs();
  }
}, 60000); // Jede Minute prüfen

// Automatisches Speichern alle 5 Minuten
setInterval(() => {
  saveData();
  console.log('⏰ Auto-Save durchgeführt');
}, 5 * 60 * 1000);

// Graceful Shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Server wird beendet...');
  saveData();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Server wird beendet (SIGTERM)...');
  saveData();
  process.exit(0);
});
