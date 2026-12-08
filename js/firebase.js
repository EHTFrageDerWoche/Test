import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getFirestore, doc, getDoc, getDocs, collection, query, where } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDswqItdPNZDDJ-hP9ixGdc5yWLAKX1IwQ",
  authDomain: "eht-frage-der-woche.firebaseapp.com",
  projectId: "eht-frage-der-woche",
  storageBucket: "eht-frage-der-woche.firebasestorage.app",
  messagingSenderId: "404524016269",
  appId: "1:404524016269:web:35fec3373981c744a078c4"
};

export const app = initializeApp(FIREBASE_CONFIG);
export const db = getFirestore(app);
export const auth = getAuth(app);
auth.languageCode = "de";

export const secondaryApp = initializeApp(FIREBASE_CONFIG, "AdminCreatorApp");
export const secondaryAuth = getAuth(secondaryApp);
secondaryAuth.languageCode = "de";

export const SUPER_ADMIN_UID = "c9RRasTzUPWW1SvNzKEMoLYdu753";
export const TECH_EMAIL_DOMAIN = "@tippspiel.eht-elmshorn.local";
export const TIPP_SESSION_STORAGE_KEY = "eht_tippspiel_active_uid";
export const MAX_VOTING_ITEMS = 15;

export const BLOCKED_TIPPSPIEL_EMAILS = [
  "fragederwoche@gmx.net"
];

export const DEFAULT_HANDBALLNET_URLS = {
  mA1: "https://www.handball.net/team/92699?season_id=2627",
  mA2: "https://www.handball.net/team/92698?season_id=2627&phaseId=13403"
};

export const DEFAULT_ROSTERS = {
  mA1: [
    "Aaron H.", "Jonathan P.", "Marius B.", "Jonathan W.", "Mika T.",
    "Laurenz Lasse R.", "Magnus R.", "Thore Niklas W.", "Max D.", "Noah H.",
    "Leon Pascal J.", "Jul Emile W.", "Ake S.", "Tim D.", "Bjarne R.",
    "Mathis G.", "Bela K.", "Jarne E.", "Jonas S.", "Liam P.",
    "Emil G.", "Jonathan B."
  ],
  mA2: [
    "Liam P.", "Jul Emile W.", "Theo E.", "Mathis G.", "Bela K.",
    "Jonte S.", "Moritz B.", "Jonathan B.", "Ake S.", "Viggo Henri L.",
    "Vincent S.", "Marten S.", "Jarne E.", "Jonas S.", "Bjarne R.",
    "Stig A.", "Jona T.", "Emil G.", "Thore Niklas W.", "Mika T.",
    "Anton M.", "Fabian G."
  ]
};

const BAD_WORDS = [
  "arschloch", "bastard", "drecksau", "fick", "fotze", "hurensohn",
  "missgeburt", "nutte", "schlampe", "schwuchtel", "spast", "verpiss",
  "vollidiot", "wichser", "wixer", "nazi", "hitler", "umbringen", "kys"
];

export function setStatusMessage(el, text, type = "neutral") {
  if (!el) return;
  el.textContent = text;
  el.classList.remove("text-error", "text-success", "text-muted");
  if (type === "error") el.classList.add("text-error");
  else if (type === "success") el.classList.add("text-success");
  else if (type === "muted") el.classList.add("text-muted");
}

export function containsOffensiveLanguage(input) {
  if (!input) return false;
  const normalized = input
    .toLowerCase()
    .replace(/@/g, "a")
    .replace(/3/g, "e")
    .replace(/[1!]/g, "i")
    .replace(/0/g, "o")
    .replace(/[$5]/g, "s")
    .replace(/[^a-zäöüß]/g, "");

  return BAD_WORDS.some((word) => normalized.includes(word));
}

export function isBlockedTippspielEmail(email) {
  if (!email) return false;
  return BLOCKED_TIPPSPIEL_EMAILS.includes(email.trim().toLowerCase());
}

export function isSuperAdminUser(user) {
  return Boolean(user && user.uid && user.uid === SUPER_ADMIN_UID);
}

export async function getAdminRoleInfo(user) {
  if (!user) return { isAdmin: false, isSuperAdmin: false };
  if (user.uid === SUPER_ADMIN_UID) return { isAdmin: true, isSuperAdmin: true };
  if (!user.email) return { isAdmin: false, isSuperAdmin: false };

  const emailLower = user.email.toLowerCase();
  if (emailLower.endsWith(TECH_EMAIL_DOMAIN)) {
    return { isAdmin: false, isSuperAdmin: false };
  }

  try {
    const adminDocSnap = await getDoc(doc(db, "admins", emailLower));
    if (adminDocSnap.exists()) {
      return { isAdmin: true, isSuperAdmin: false };
    }
  } catch (err) {
    console.warn("Admin-Rollenprüfung fehlgeschlagen:", err);
  }
  return { isAdmin: false, isSuperAdmin: false };
}

export function usernameToTechEmail(username) {
  const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
  return `${clean}${TECH_EMAIL_DOMAIN}`;
}

export function hasRealRecoveryEmail(user) {
  return Boolean(user && user.email && !user.email.toLowerCase().endsWith(TECH_EMAIL_DOMAIN));
}

export function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.toLowerCase().endsWith(TECH_EMAIL_DOMAIN);
}

export function formatGermanKickoff(isoStr) {
  if (!isoStr) return "Noch nicht festgelegt";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr;
  return `${d.toLocaleString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  })} Uhr`;
}

export function formatShortKickoff(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
}

export async function fetchTeamMatches(teamKey) {
  const q = query(collection(db, "tippspiel_matches"), where("teamKey", "==", teamKey));
  const snap = await getDocs(q);
  const matches = [];

  snap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data && data.opponent) {
      matches.push({
        docId: docSnap.id,
        matchId: data.matchId || docSnap.id,
        ...data
      });
    }
  });

  if (matches.length === 0) {
    const legacySnap = await getDoc(doc(db, "tippspiel_matches", teamKey));
    if (legacySnap.exists() && legacySnap.data().opponent) {
      const data = legacySnap.data();
      matches.push({
        docId: legacySnap.id,
        matchId: data.matchId || legacySnap.id,
        teamKey,
        ...data
      });
    }
  }

  matches.sort((a, b) => new Date(a.kickoff || 0).getTime() - new Date(b.kickoff || 0).getTime());
  return matches;
}
