import { collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, doc, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, verifyBeforeUpdateEmail, updateEmail, updatePassword, EmailAuthProvider, reauthenticateWithCredential, signOut, deleteUser } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  db, auth, TIPP_SESSION_STORAGE_KEY, DEFAULT_HANDBALLNET_URLS, DEFAULT_ROSTERS,
  containsOffensiveLanguage, isBlockedTippspielEmail, getAdminRoleInfo,
  usernameToTechEmail, hasRealRecoveryEmail, isValidEmailFormat,
  formatGermanKickoff, formatShortKickoff, fetchTeamMatches, setStatusMessage
} from "./firebase.js";

let currentTippTeam = "mA1";
let currentTippUserProfile = null;
let currentTeamMatches = [];
let selectedFanMatchId = null;
let currentMatchData = null;
let countdownInterval = null;
let isRegisteringTippUser = false;

function formatRegistrationDate(user, profile) {
  if (profile && profile.createdAt && typeof profile.createdAt.toDate === "function") {
    return profile.createdAt.toDate().toLocaleDateString("de-DE", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric"
    });
  }
  if (user && user.metadata && user.metadata.creationTime) {
    const d = new Date(user.metadata.creationTime);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
      });
    }
  }
  return "–";
}

function updateCountdownDisplay(kickoffIso, isEvaluated) {
  const strip = document.getElementById("match-status-strip");
  const saveBtn = document.getElementById("save-tip-btn");
  const homeInput = document.getElementById("tip-home-goals");
  const awayInput = document.getElementById("tip-away-goals");
  const scorerSelect = document.getElementById("tip-scorer-select");

  if (!kickoffIso) {
    strip.className = "match-status-strip locked";
    strip.textContent = "Aktuell noch kein Spiel angesetzt";
    saveBtn.disabled = true;
    homeInput.disabled = true;
    awayInput.disabled = true;
    scorerSelect.disabled = true;
    return;
  }

  const kickoffTime = new Date(kickoffIso).getTime();
  const diff = kickoffTime - Date.now();

  if (isEvaluated || diff <= 0) {
    strip.className = "match-status-strip locked";
    strip.textContent = isEvaluated
      ? "Spiel beendet & ausgewertet"
      : "Voting geschlossen (Spiel läuft / beendet)";
    saveBtn.disabled = true;
    homeInput.disabled = true;
    awayInput.disabled = true;
    scorerSelect.disabled = true;
  } else {
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    strip.className = "match-status-strip";
    strip.textContent = hours >= 24
      ? `Voting offen • Noch ${Math.floor(hours / 24)} Tage, ${hours % 24} Std.`
      : `Voting offen • Schließt in ${hours} Std. ${mins} Min.`;
    saveBtn.disabled = false;
    homeInput.disabled = false;
    awayInput.disabled = false;
    scorerSelect.disabled = false;
  }
}

async function renderSelectedFanMatch(teamKey, matchObj) {
  if (countdownInterval) clearInterval(countdownInterval);
  currentMatchData = matchObj;

  const teamLabel = teamKey === "mA1" ? "EHT mA1" : "EHT mA2";
  const teamDefaultUrl = DEFAULT_HANDBALLNET_URLS[teamKey] || "https://www.handball.net";
  const standardRoster = DEFAULT_ROSTERS[teamKey] || [];

  const titleEl = document.getElementById("match-teams-title");
  const kickoffEl = document.getElementById("match-kickoff-info");
  const scorerSelect = document.getElementById("tip-scorer-select");
  const hnLink = document.getElementById("match-handballnet-link");
  const summaryEl = document.getElementById("my-tip-summary");

  summaryEl.classList.add("hidden");
  setStatusMessage(document.getElementById("tip-save-status"), "");

  if (!matchObj) {
    titleEl.textContent = "Noch kein Spiel eingetragen";
    kickoffEl.textContent = "Sobald das nächste Spiel auf handball.net feststeht, erscheint es hier.";
    hnLink.href = teamDefaultUrl;
    scorerSelect.innerHTML = "";
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = "Bitte Spieler auswählen...";
    scorerSelect.appendChild(defaultOpt);

    standardRoster.forEach((player) => {
      const opt = document.createElement("option");
      opt.value = player;
      opt.textContent = player;
      scorerSelect.appendChild(opt);
    });
    updateCountdownDisplay(null, false);
    return;
  }

  const isHome = Boolean(matchObj.isHome);
  const homeName = isHome ? teamLabel : matchObj.opponent;
  const awayName = isHome ? matchObj.opponent : teamLabel;

  titleEl.textContent = `${homeName} vs. ${awayName}`;
  document.getElementById("tip-home-label").textContent = homeName;
  document.getElementById("tip-away-label").textContent = awayName;

  let kickoffText = `Anwurf: ${formatGermanKickoff(matchObj.kickoff)}`;
  if (matchObj.evaluated && matchObj.finalHomeGoals !== null) {
    kickoffText += ` • Endstand: ${matchObj.finalHomeGoals} : ${matchObj.finalAwayGoals}`;
  }
  kickoffEl.textContent = kickoffText;

  const savedUrl = (matchObj.handballNetUrl || "").trim();
  hnLink.href = (savedUrl && savedUrl !== "https://www.handball.net") ? savedUrl : teamDefaultUrl;

  const players = (Array.isArray(matchObj.players) && matchObj.players.length > 0) ? matchObj.players : standardRoster;
  scorerSelect.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = "Bitte Spieler auswählen...";
  scorerSelect.appendChild(placeholderOpt);

  players.forEach((player) => {
    const opt = document.createElement("option");
    opt.value = player;
    opt.textContent = player;
    scorerSelect.appendChild(opt);
  });

  updateCountdownDisplay(matchObj.kickoff, Boolean(matchObj.evaluated));
  countdownInterval = setInterval(() => {
    if (currentMatchData) {
      updateCountdownDisplay(currentMatchData.kickoff, Boolean(currentMatchData.evaluated));
    }
  }, 30000);

  if (currentTippUserProfile && matchObj.matchId) {
    const tipDocId = `${matchObj.matchId}_${currentTippUserProfile.uid}`;
    const existingTipSnap = await getDoc(doc(db, "tippspiel_tips", tipDocId));
    if (existingTipSnap.exists()) {
      const tip = existingTipSnap.data();
      document.getElementById("tip-home-goals").value = tip.homeGoals;
      document.getElementById("tip-away-goals").value = tip.awayGoals;
      scorerSelect.value = tip.topScorer;

      summaryEl.classList.remove("hidden");
      let summaryText = `Dein gespeicherter Tipp: ${tip.homeGoals} : ${tip.awayGoals} • Top-Torschütze: ${tip.topScorer}`;
      if (typeof tip.pointsEarned === "number") {
        summaryText += ` → Du hast ${tip.pointsEarned} ${tip.pointsEarned === 1 ? "Punkt" : "Punkte"} geholt!`;
      }
      summaryEl.textContent = summaryText;
    } else {
      document.getElementById("tip-home-goals").value = "";
      document.getElementById("tip-away-goals").value = "";
      scorerSelect.value = "";
    }
  }
}

async function loadTeamLeaderboard(teamKey) {
  const bodyEl = document.getElementById("leaderboard-body");
  const countBadge = document.getElementById("leaderboard-user-count");
  const pointsField = teamKey === "mA1" ? "points_mA1" : "points_mA2";

  try {
    const usersSnap = await getDocs(collection(db, "tippspiel_users"));
    const users = [];
    usersSnap.forEach((docSnap) => {
      const data = docSnap.data();
      users.push({
        uid: docSnap.id,
        username: data.username || "Fan",
        points: Number(data[pointsField]) || 0
      });
    });

    users.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return a.username.localeCompare(b.username, "de");
    });

    countBadge.textContent = `${users.length} Tipper`;
    bodyEl.innerHTML = "";

    if (users.length === 0) {
      const emptyP = document.createElement("p");
      emptyP.className = "empty-hint p-md";
      emptyP.textContent = "Noch keine Tipper registriert.";
      bodyEl.appendChild(emptyP);
      return;
    }

    const table = document.createElement("table");
    table.className = "leaderboard-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const thRank = document.createElement("th");
    thRank.className = "col-rank";
    thRank.textContent = "Platz";

    const thUser = document.createElement("th");
    thUser.textContent = "Benutzer";

    const thPts = document.createElement("th");
    thPts.className = "right";
    thPts.textContent = "Punkte";

    headRow.append(thRank, thUser, thPts);
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };

    users.forEach((u, idx) => {
      const rank = idx + 1;
      const tr = document.createElement("tr");
      if (currentTippUserProfile && u.uid === currentTippUserProfile.uid) {
        tr.className = "me-row";
      }

      const rankCell = document.createElement("td");
      rankCell.textContent = medals[rank] || `${rank}.`;

      const nameCell = document.createElement("td");
      nameCell.textContent = currentTippUserProfile && u.uid === currentTippUserProfile.uid
        ? `${u.username} (Du)`
        : u.username;

      const ptsCell = document.createElement("td");
      ptsCell.className = "right";
      const pill = document.createElement("span");
      pill.className = "points-pill";
      pill.textContent = `${u.points} Pkt.`;
      ptsCell.appendChild(pill);

      tr.append(rankCell, nameCell, ptsCell);
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    bodyEl.appendChild(table);
  } catch (err) {
    console.error("Tabelle konnte nicht geladen werden:", err);
    bodyEl.innerHTML = "";
    const errP = document.createElement("p");
    errP.className = "empty-hint p-md text-error";
    errP.textContent = "Tabelle konnte nicht geladen werden.";
    bodyEl.appendChild(errP);
  }
}

export async function loadTippspielTeamView(teamKey) {
  const teamLabel = teamKey === "mA1" ? "EHT mA1" : "EHT mA2";
  document.getElementById("match-team-badge").textContent = `${teamLabel} • Spiel`;
  document.getElementById("leaderboard-title").textContent = `Tabelle – ${teamLabel}`;

  currentTeamMatches = await fetchTeamMatches(teamKey);
  const switcherEl = document.getElementById("fan-match-switcher");

  if (currentTeamMatches.length === 0) {
    switcherEl.classList.add("hidden");
    switcherEl.innerHTML = "";
    await renderSelectedFanMatch(teamKey, null);
  } else {
    if (!selectedFanMatchId || !currentTeamMatches.some((m) => m.matchId === selectedFanMatchId)) {
      const now = Date.now();
      const nextOpen = currentTeamMatches.find((m) => !m.evaluated && new Date(m.kickoff).getTime() > now);
      const fallback = nextOpen || currentTeamMatches[currentTeamMatches.length - 1];
      selectedFanMatchId = fallback.matchId;
    }

    if (currentTeamMatches.length > 1) {
      switcherEl.classList.remove("hidden");
      switcherEl.innerHTML = "";
      currentTeamMatches.forEach((m) => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = `fan-match-pill${m.matchId === selectedFanMatchId ? " active" : ""}`;
        const dateShort = formatShortKickoff(m.kickoff);
        const prefix = m.isHome ? "vs." : "@";
        const statusIcon = m.evaluated ? "🏁 " : "";
        pill.textContent = `${statusIcon}${dateShort ? `${dateShort} ` : ""}${prefix} ${m.opponent}`;
        pill.addEventListener("click", async () => {
          selectedFanMatchId = m.matchId;
          switcherEl.querySelectorAll(".fan-match-pill").forEach((p) => p.classList.remove("active"));
          pill.classList.add("active");
          await renderSelectedFanMatch(teamKey, m);
        });
        switcherEl.appendChild(pill);
      });
    } else {
      switcherEl.classList.add("hidden");
      switcherEl.innerHTML = "";
    }

    const chosenMatch = currentTeamMatches.find((m) => m.matchId === selectedFanMatchId) || currentTeamMatches[0];
    await renderSelectedFanMatch(teamKey, chosenMatch);
  }

  await loadTeamLeaderboard(teamKey);
}

async function populateAccountInfoPanel() {
  const user = auth.currentUser;
  if (!user || !currentTippUserProfile) return;

  const recoveryActive = hasRealRecoveryEmail(user);
  const ptsA1 = Number(currentTippUserProfile.points_mA1) || 0;
  const ptsA2 = Number(currentTippUserProfile.points_mA2) || 0;

  document.getElementById("acc-info-username").textContent = `@${currentTippUserProfile.username}`;
  document.getElementById("acc-info-created").textContent = formatRegistrationDate(user, currentTippUserProfile);
  document.getElementById("acc-info-points").textContent = `mA1: ${ptsA1} Pkt. • mA2: ${ptsA2} Pkt.`;

  const emailValEl = document.getElementById("acc-info-email");
  const emailHeadingEl = document.getElementById("acc-email-heading");
  const emailDescEl = document.getElementById("acc-email-desc");
  const newEmailLabelEl = document.getElementById("acc-new-email-label");
  const removeEmailBox = document.getElementById("acc-remove-email-box");
  const removeUsernameHint = document.getElementById("acc-remove-username-hint");

  const roleInfo = await getAdminRoleInfo(user);
  const adminLockNotice = document.getElementById("acc-admin-email-lock-notice");
  const emailControlsWrap = document.getElementById("acc-email-controls");

  emailValEl.classList.remove("text-success", "text-muted");

  if (recoveryActive) {
    emailValEl.textContent = user.email;
    emailValEl.classList.add("text-success");
    emailHeadingEl.textContent = "E-Mail-Adresse ändern oder löschen";
    emailDescEl.textContent = "Du kannst deine hinterlegte E-Mail-Adresse hier auf eine neue Adresse ändern oder komplett aus deinem Konto entfernen.";
    newEmailLabelEl.textContent = "Neue E-Mail-Adresse";
    removeUsernameHint.textContent = currentTippUserProfile.username;

    if (roleInfo.isAdmin) {
      adminLockNotice.classList.remove("hidden");
      emailControlsWrap.classList.add("hidden");
    } else {
      adminLockNotice.classList.add("hidden");
      emailControlsWrap.classList.remove("hidden");
      removeEmailBox.classList.remove("hidden");
    }
  } else {
    emailValEl.textContent = "Keine E-Mail hinterlegt";
    emailValEl.classList.add("text-muted");
    emailHeadingEl.textContent = "E-Mail-Adresse nachträglich hinterlegen";
    emailDescEl.textContent = "Hinterlege freiwillig eine E-Mail-Adresse, um dich damit einzuloggen und dein Passwort selbst zurücksetzen zu können.";
    newEmailLabelEl.textContent = "Gewünschte E-Mail-Adresse";
    adminLockNotice.classList.add("hidden");
    emailControlsWrap.classList.remove("hidden");
    removeEmailBox.classList.add("hidden");
  }
}

export async function refreshTippspielAuthState() {
  const authSec = document.getElementById("tipp-auth-section");
  const mainSec = document.getElementById("tipp-main-section");
  const adminNoticeBanner = document.getElementById("tipp-admin-info-banner");
  const accountSettingsDrawer = document.getElementById("account-settings-drawer");
  const toggleAccountDrawerBtn = document.getElementById("toggle-account-drawer-btn");
  const tippAuthMsg = document.getElementById("tipp-auth-msg");
  const user = auth.currentUser;

  const closeDrawer = () => {
    accountSettingsDrawer.classList.add("hidden");
    toggleAccountDrawerBtn.classList.remove("blue-active");
    toggleAccountDrawerBtn.classList.add("blue-outline");
  };

  adminNoticeBanner.classList.add("hidden");

  if (!user) {
    currentTippUserProfile = null;
    sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
    closeDrawer();
    authSec.classList.remove("hidden");
    mainSec.classList.add("hidden");
    return;
  }

  if (isRegisteringTippUser) return;

  const roleInfo = await getAdminRoleInfo(user);

  if (roleInfo.isAdmin && sessionStorage.getItem(TIPP_SESSION_STORAGE_KEY) !== user.uid) {
    currentTippUserProfile = null;
    closeDrawer();
    adminNoticeBanner.classList.remove("hidden");
    authSec.classList.remove("hidden");
    mainSec.classList.add("hidden");
    return;
  }

  const recoveryActive = hasRealRecoveryEmail(user);
  const userDocRef = doc(db, "tippspiel_users", user.uid);
  const userSnap = await getDoc(userDocRef);

  if (!userSnap.exists()) {
    sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
    currentTippUserProfile = null;
    closeDrawer();
    authSec.classList.remove("hidden");
    mainSec.classList.add("hidden");

    if (roleInfo.isAdmin) {
      adminNoticeBanner.classList.remove("hidden");
    } else {
      await signOut(auth);
      setStatusMessage(tippAuthMsg, "Dein Tippspiel-Konto wurde vom Administrator entfernt.", "error");
    }
    return;
  }

  if (Boolean(userSnap.data().hasRecoveryEmail) !== recoveryActive) {
    await updateDoc(userDocRef, { hasRecoveryEmail: recoveryActive });
  }

  sessionStorage.setItem(TIPP_SESSION_STORAGE_KEY, user.uid);
  currentTippUserProfile = { uid: user.uid, ...userSnap.data(), hasRecoveryEmail: recoveryActive };
  document.getElementById("tipp-current-username").textContent = `@${currentTippUserProfile.username}`;

  const recoveryBadge = document.getElementById("recovery-active-badge");
  recoveryBadge.classList.toggle("hidden", !recoveryActive);

  if (!accountSettingsDrawer.classList.contains("hidden")) {
    await populateAccountInfoPanel();
  }

  authSec.classList.add("hidden");
  mainSec.classList.remove("hidden");

  selectedFanMatchId = null;
  await loadTippspielTeamView(currentTippTeam);
}

export function initTippspielModule() {
  const tippAuthTabs = document.getElementById("tipp-auth-tabs");
  const tabTippLogin = document.getElementById("tab-tipp-login");
  const tabTippRegister = document.getElementById("tab-tipp-register");
  const tippLoginForm = document.getElementById("tipp-login-form");
  const tippRegisterForm = document.getElementById("tipp-register-form");
  const tippResetPanel = document.getElementById("tipp-reset-panel");
  const tippAuthMsg = document.getElementById("tipp-auth-msg");

  if (!tippLoginForm) return;

  function showLoginFormPanel() {
    tippAuthTabs.classList.remove("hidden");
    tabTippLogin.classList.add("active");
    tabTippRegister.classList.remove("active");
    tippLoginForm.classList.remove("hidden");
    tippRegisterForm.classList.add("hidden");
    tippResetPanel.classList.add("hidden");
    setStatusMessage(tippAuthMsg, "");
  }

  function showRegisterFormPanel() {
    tippAuthTabs.classList.remove("hidden");
    tabTippRegister.classList.add("active");
    tabTippLogin.classList.remove("active");
    tippRegisterForm.classList.remove("hidden");
    tippLoginForm.classList.add("hidden");
    tippResetPanel.classList.add("hidden");
    setStatusMessage(tippAuthMsg, "");
  }

  tabTippLogin.addEventListener("click", showLoginFormPanel);
  tabTippRegister.addEventListener("click", showRegisterFormPanel);

  document.getElementById("open-forgot-pw-btn").addEventListener("click", () => {
    tippAuthTabs.classList.add("hidden");
    tippLoginForm.classList.add("hidden");
    tippRegisterForm.classList.add("hidden");
    tippResetPanel.classList.remove("hidden");
    setStatusMessage(tippAuthMsg, "");

    const typedIdentifier = document.getElementById("tipp-login-identifier").value.trim();
    if (typedIdentifier.includes("@")) {
      document.getElementById("tipp-reset-email").value = typedIdentifier;
    }
    document.getElementById("tipp-reset-email").focus();
  });

  document.getElementById("close-forgot-pw-btn").addEventListener("click", showLoginFormPanel);

  document.getElementById("tipp-reset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const resetEmail = document.getElementById("tipp-reset-email").value.trim();
    const submitBtn = document.getElementById("tipp-reset-submit");

    if (!isValidEmailFormat(resetEmail)) {
      setStatusMessage(tippAuthMsg, "Bitte gib eine gültige E-Mail-Adresse ein.", "error");
      return;
    }

    if (isBlockedTippspielEmail(resetEmail)) {
      setStatusMessage(tippAuthMsg, "Für diese E-Mail-Adresse ist kein Tippspiel-Reset möglich.", "error");
      return;
    }

    submitBtn.disabled = true;
    setStatusMessage(tippAuthMsg, "");

    try {
      await sendPasswordResetEmail(auth, resetEmail);
      setStatusMessage(
        tippAuthMsg,
        "Falls ein Konto mit dieser E-Mail existiert, wurde dir ein Link zum Zurücksetzen geschickt (bitte auch Spam-Ordner prüfen).",
        "success"
      );
    } catch (err) {
      if (err.code === "auth/invalid-email") {
        setStatusMessage(tippAuthMsg, "Diese E-Mail-Adresse ist ungültig.", "error");
      } else if (err.code === "auth/too-many-requests") {
        setStatusMessage(tippAuthMsg, "Zu viele Versuche. Bitte warte einen Moment.", "error");
      } else {
        setStatusMessage(tippAuthMsg, "Reset-E-Mail konnte nicht gesendet werden. Bitte erneut versuchen.", "error");
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  document.getElementById("toggle-privacy-info").addEventListener("click", () => {
    document.getElementById("privacy-info-box").classList.toggle("hidden");
  });

  tippRegisterForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatusMessage(tippAuthMsg, "");

    const rawUsername = document.getElementById("tipp-reg-username").value.trim();
    const optionalEmail = document.getElementById("tipp-reg-email").value.trim();
    const password = document.getElementById("tipp-reg-password").value;
    const privacyAccepted = document.getElementById("tipp-privacy-check").checked;

    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(rawUsername)) {
      setStatusMessage(tippAuthMsg, "Bitte nutze 3–20 Zeichen (Buchstaben, Zahlen, _ oder -).", "error");
      return;
    }

    if (containsOffensiveLanguage(rawUsername)) {
      setStatusMessage(tippAuthMsg, "Dieser Benutzername ist nicht erlaubt.", "error");
      return;
    }

    if (optionalEmail && !isValidEmailFormat(optionalEmail)) {
      setStatusMessage(tippAuthMsg, "Bitte gib eine gültige E-Mail-Adresse ein oder lass das Feld leer.", "error");
      return;
    }

    if (optionalEmail && isBlockedTippspielEmail(optionalEmail)) {
      setStatusMessage(tippAuthMsg, "Diese E-Mail-Adresse ist für das Tippspiel gesperrt.", "error");
      return;
    }

    if (!privacyAccepted) {
      setStatusMessage(tippAuthMsg, "Bitte stimme zuerst den Datenschutzhinweisen zu.", "error");
      return;
    }

    const btn = document.getElementById("tipp-reg-submit");
    btn.disabled = true;
    isRegisteringTippUser = true;

    try {
      const usernameQuery = query(
        collection(db, "tippspiel_users"),
        where("usernameLower", "==", rawUsername.toLowerCase())
      );
      const existingSnap = await getDocs(usernameQuery);
      if (!existingSnap.empty) {
        setStatusMessage(tippAuthMsg, "Dieser Benutzername ist leider schon vergeben.", "error");
        return;
      }

      const currentLoggedInUser = auth.currentUser;
      const isSameLoggedInEmail = Boolean(
        currentLoggedInUser &&
        optionalEmail &&
        currentLoggedInUser.email &&
        currentLoggedInUser.email.toLowerCase() === optionalEmail.toLowerCase()
      );

      let targetUid;
      if (isSameLoggedInEmail) {
        const existingProfileSnap = await getDoc(doc(db, "tippspiel_users", currentLoggedInUser.uid));
        if (existingProfileSnap.exists()) {
          setStatusMessage(tippAuthMsg, "Für dieses Konto existiert bereits ein Tippspiel-Profil. Bitte nutze „Einloggen“.", "error");
          return;
        }
        targetUid = currentLoggedInUser.uid;
      } else {
        const authEmail = optionalEmail || usernameToTechEmail(rawUsername);
        const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
        targetUid = cred.user.uid;
      }

      await setDoc(doc(db, "tippspiel_users", targetUid), {
        username: rawUsername,
        usernameLower: rawUsername.toLowerCase(),
        hasRecoveryEmail: Boolean(optionalEmail),
        points_mA1: 0,
        points_mA2: 0,
        privacyAccepted: true,
        privacyAcceptedAt: serverTimestamp(),
        createdAt: serverTimestamp()
      });

      sessionStorage.setItem(TIPP_SESSION_STORAGE_KEY, targetUid);
      isRegisteringTippUser = false;
      tippRegisterForm.reset();
      await refreshTippspielAuthState();
    } catch (err) {
      if (err.code === "auth/email-already-in-use") {
        setStatusMessage(
          tippAuthMsg,
          optionalEmail
            ? "Diese E-Mail-Adresse oder dieser Benutzername wird bereits verwendet."
            : "Dieser Benutzername ist leider schon vergeben.",
          "error"
        );
      } else if (err.code === "auth/weak-password") {
        setStatusMessage(tippAuthMsg, "Das Passwort muss mindestens 6 Zeichen lang sein.", "error");
      } else {
        setStatusMessage(tippAuthMsg, "Registrierung fehlgeschlagen. Bitte erneut versuchen.", "error");
      }
    } finally {
      isRegisteringTippUser = false;
      btn.disabled = false;
    }
  });

  tippLoginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatusMessage(tippAuthMsg, "");

    const identifier = document.getElementById("tipp-login-identifier").value.trim();
    const password = document.getElementById("tipp-login-password").value;

    if (!identifier) return;

    if (isBlockedTippspielEmail(identifier)) {
      setStatusMessage(tippAuthMsg, "Diese E-Mail-Adresse kann nicht für das Tippspiel verwendet werden.", "error");
      return;
    }

    const btn = document.getElementById("tipp-login-submit");
    btn.disabled = true;

    try {
      const isEmailLogin = identifier.includes("@");
      const loginEmail = isEmailLogin ? identifier : usernameToTechEmail(identifier);

      const cred = await signInWithEmailAndPassword(auth, loginEmail, password);
      const profileSnap = await getDoc(doc(db, "tippspiel_users", cred.user.uid));

      if (!profileSnap.exists()) {
        const roleInfo = await getAdminRoleInfo(cred.user);
        if (roleInfo.isAdmin) {
          setStatusMessage(
            tippAuthMsg,
            "Dieses Admin-Konto nimmt noch nicht am Tippspiel teil. Bitte wechsle oben auf „Registrieren“, um dir ein Tippspiel-Profil zu erstellen.",
            "error"
          );
        } else {
          await signOut(auth);
          setStatusMessage(tippAuthMsg, "Für dieses Konto existiert kein Tippspiel-Profil. Bitte registriere dich neu.", "error");
        }
        return;
      }

      sessionStorage.setItem(TIPP_SESSION_STORAGE_KEY, cred.user.uid);
      tippLoginForm.reset();
      await refreshTippspielAuthState();
    } catch (err) {
      if (!identifier.includes("@")) {
        try {
          const uQuery = query(
            collection(db, "tippspiel_users"),
            where("usernameLower", "==", identifier.toLowerCase())
          );
          const uSnap = await getDocs(uQuery);
          if (!uSnap.empty && uSnap.docs[0].data().hasRecoveryEmail) {
            setStatusMessage(
              tippAuthMsg,
              "Für diesen Account ist eine E-Mail hinterlegt – bitte melde dich mit deiner E-Mail-Adresse an (oder nutze „Passwort vergessen?“).",
              "error"
            );
            btn.disabled = false;
            return;
          }
        } catch (lookupErr) {
          console.warn("Benutzername-Prüfung fehlgeschlagen:", lookupErr);
        }
      }
      setStatusMessage(tippAuthMsg, "Benutzername/E-Mail oder Passwort falsch.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Mein Konto & Einstellungen
  const accountSettingsDrawer = document.getElementById("account-settings-drawer");
  const toggleAccountDrawerBtn = document.getElementById("toggle-account-drawer-btn");
  const accEmailMsg = document.getElementById("acc-email-msg");
  const accPwMsg = document.getElementById("acc-pw-msg");

  function setAccountDrawerOpen(isOpen) {
    if (isOpen) {
      accountSettingsDrawer.classList.remove("hidden");
      toggleAccountDrawerBtn.classList.add("blue-active");
      toggleAccountDrawerBtn.classList.remove("blue-outline");
      setStatusMessage(accEmailMsg, "");
      setStatusMessage(accPwMsg, "");
      populateAccountInfoPanel();
    } else {
      accountSettingsDrawer.classList.add("hidden");
      toggleAccountDrawerBtn.classList.remove("blue-active");
      toggleAccountDrawerBtn.classList.add("blue-outline");
    }
  }

  toggleAccountDrawerBtn.addEventListener("click", () => {
    setAccountDrawerOpen(accountSettingsDrawer.classList.contains("hidden"));
  });

  document.getElementById("close-account-drawer-btn").addEventListener("click", () => {
    setAccountDrawerOpen(false);
  });

  document.getElementById("acc-update-email-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || !currentTippUserProfile) return;

    const newEmail = document.getElementById("acc-new-email-input").value.trim();
    const currentPw = document.getElementById("acc-email-current-pw").value;
    const submitBtn = document.getElementById("acc-update-email-submit");

    setStatusMessage(accEmailMsg, "");

    if (!isValidEmailFormat(newEmail)) {
      setStatusMessage(accEmailMsg, "Bitte gib eine gültige E-Mail-Adresse ein.", "error");
      return;
    }

    if (isBlockedTippspielEmail(newEmail)) {
      setStatusMessage(accEmailMsg, "Diese E-Mail-Adresse ist für das Tippspiel gesperrt.", "error");
      return;
    }

    if (user.email && user.email.toLowerCase() === newEmail.toLowerCase()) {
      setStatusMessage(accEmailMsg, "Diese E-Mail-Adresse ist bereits in deinem Konto hinterlegt.", "error");
      return;
    }

    submitBtn.disabled = true;

    try {
      const credential = EmailAuthProvider.credential(user.email, currentPw);
      await reauthenticateWithCredential(user, credential);
      await verifyBeforeUpdateEmail(user, newEmail);

      document.getElementById("acc-update-email-form").reset();
      setStatusMessage(
        accEmailMsg,
        `Bestätigungs-Link an „${newEmail}“ gesendet! Bitte klicke auf den Link in deiner E-Mail (auch Spam-Ordner prüfen), um die Änderung abzuschließen.`,
        "success"
      );
    } catch (err) {
      if (err.code === "auth/wrong-password" || err.code === "auth/invalid-credential") {
        setStatusMessage(accEmailMsg, "Das eingegebene aktuelle Passwort ist falsch.", "error");
      } else if (err.code === "auth/email-already-in-use") {
        setStatusMessage(accEmailMsg, "Diese E-Mail-Adresse wird bereits von einem anderen Konto verwendet.", "error");
      } else if (err.code === "auth/invalid-email") {
        setStatusMessage(accEmailMsg, "Diese E-Mail-Adresse ist ungültig.", "error");
      } else if (err.code === "auth/too-many-requests") {
        setStatusMessage(accEmailMsg, "Zu viele Versuche. Bitte warte einen kurzen Moment.", "error");
      } else {
        setStatusMessage(accEmailMsg, "E-Mail-Änderung konnte nicht gestartet werden. Bitte erneut versuchen.", "error");
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  document.getElementById("acc-refresh-email-status-btn").addEventListener("click", async () => {
    const user = auth.currentUser;
    if (!user) return;
    setStatusMessage(accEmailMsg, "");
    try {
      await user.reload();
      await refreshTippspielAuthState();
      if (hasRealRecoveryEmail(auth.currentUser)) {
        setStatusMessage(accEmailMsg, `E-Mail-Adresse (${auth.currentUser.email}) ist jetzt aktiv!`, "success");
      } else {
        setStatusMessage(accEmailMsg, "Noch nicht bestätigt – bitte klicke zuerst auf den Link in deinem Postfach.", "muted");
      }
    } catch (err) {
      setStatusMessage(accEmailMsg, "Bitte logge dich einmal neu ein, um die Änderung zu übernehmen.", "error");
    }
  });

  document.getElementById("acc-remove-email-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || !currentTippUserProfile) return;

    const roleInfo = await getAdminRoleInfo(user);
    if (roleInfo.isAdmin) {
      setStatusMessage(accEmailMsg, "Admin-E-Mail-Adressen können hier nicht gelöscht werden.", "error");
      return;
    }

    const currentPw = document.getElementById("acc-remove-email-pw").value;
    const submitBtn = document.getElementById("acc-remove-email-submit");

    if (!confirm(`Möchtest du deine E-Mail-Adresse (${user.email}) wirklich aus deinem Konto löschen? Danach meldest du dich wieder mit deinem Benutzernamen „${currentTippUserProfile.username}“ an.`)) {
      return;
    }

    setStatusMessage(accEmailMsg, "");
    submitBtn.disabled = true;

    try {
      const credential = EmailAuthProvider.credential(user.email, currentPw);
      await reauthenticateWithCredential(user, credential);

      const techEmail = usernameToTechEmail(currentTippUserProfile.username);
      await updateEmail(user, techEmail);
      await updateDoc(doc(db, "tippspiel_users", user.uid), {
        hasRecoveryEmail: false
      });

      document.getElementById("acc-remove-email-form").reset();
      await refreshTippspielAuthState();
      setStatusMessage(
        accEmailMsg,
        `Deine E-Mail-Adresse wurde gelöscht. Du meldest dich ab sofort wieder mit „${currentTippUserProfile.username}“ an.`,
        "success"
      );
    } catch (err) {
      if (err.code === "auth/wrong-password" || err.code === "auth/invalid-credential") {
        setStatusMessage(accEmailMsg, "Das eingegebene Passwort ist falsch.", "error");
      } else if (err.code === "auth/operation-not-allowed") {
        setStatusMessage(accEmailMsg, "E-Mail-Entfernung ist in Firebase aktuell deaktiviert.", "error");
      } else {
        setStatusMessage(accEmailMsg, "E-Mail-Adresse konnte nicht gelöscht werden. Bitte erneut versuchen.", "error");
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  document.getElementById("acc-change-pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) return;

    const oldPw = document.getElementById("acc-old-pw").value;
    const newPw = document.getElementById("acc-new-pw").value;
    const confirmNewPw = document.getElementById("acc-new-pw-confirm").value;
    const submitBtn = document.getElementById("acc-change-pw-submit");

    setStatusMessage(accPwMsg, "");

    if (newPw.length < 6) {
      setStatusMessage(accPwMsg, "Das neue Passwort muss mindestens 6 Zeichen lang sein.", "error");
      return;
    }

    if (newPw !== confirmNewPw) {
      setStatusMessage(accPwMsg, "Die beiden neuen Passwörter stimmen nicht überein.", "error");
      return;
    }

    if (oldPw === newPw) {
      setStatusMessage(accPwMsg, "Bitte wähle ein neues Passwort, das sich vom bisherigen unterscheidet.", "error");
      return;
    }

    submitBtn.disabled = true;

    try {
      const credential = EmailAuthProvider.credential(user.email, oldPw);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPw);

      document.getElementById("acc-change-pw-form").reset();
      setStatusMessage(accPwMsg, "Dein Passwort wurde erfolgreich geändert! 🔒", "success");
    } catch (err) {
      if (err.code === "auth/wrong-password" || err.code === "auth/invalid-credential") {
        setStatusMessage(accPwMsg, "Das aktuelle Passwort ist nicht korrekt.", "error");
      } else if (err.code === "auth/weak-password") {
        setStatusMessage(accPwMsg, "Das neue Passwort ist zu schwach (mindestens 6 Zeichen).", "error");
      } else if (err.code === "auth/too-many-requests") {
        setStatusMessage(accPwMsg, "Zu viele Versuche. Bitte warte einen kurzen Moment.", "error");
      } else {
        setStatusMessage(accPwMsg, "Passwort konnte nicht geändert werden. Bitte erneut versuchen.", "error");
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  document.getElementById("tipp-logout-btn").addEventListener("click", async () => {
    const user = auth.currentUser;
    sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
    setAccountDrawerOpen(false);
    if (user) {
      const roleInfo = await getAdminRoleInfo(user);
      if (!roleInfo.isAdmin) {
        await signOut(auth);
      }
    }
    await refreshTippspielAuthState();
  });

  document.getElementById("tipp-delete-account-btn").addEventListener("click", async () => {
    const user = auth.currentUser;
    if (!user) return;
    if (!confirm("Möchtest du dein Tippspiel-Konto sowie alle deine Tipps und Punkte unwiderruflich löschen?")) return;

    try {
      const tipsQuery = query(collection(db, "tippspiel_tips"), where("uid", "==", user.uid));
      const tipsSnap = await getDocs(tipsQuery);
      await Promise.all(tipsSnap.docs.map((d) => deleteDoc(d.ref)));

      await deleteDoc(doc(db, "tippspiel_users", user.uid));
      sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
      setAccountDrawerOpen(false);

      const roleInfo = await getAdminRoleInfo(user);
      if (!roleInfo.isAdmin) {
        await deleteUser(user);
      }

      alert("Dein Tippspiel-Konto und alle zugehörigen Daten wurden vollständig gelöscht.");
      await refreshTippspielAuthState();
    } catch (err) {
      if (err.code === "auth/requires-recent-login") {
        alert("Aus Sicherheitsgründen musst du dich kurz neu einloggen, bevor du dein Konto löschen kannst.");
        sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
        setAccountDrawerOpen(false);
        await signOut(auth);
        await refreshTippspielAuthState();
      } else {
        alert("Fehler beim Löschen des Kontos.");
      }
    }
  });

  // Team-Wechsel & Tipp-Abgabe
  const teamTabMA1 = document.getElementById("team-tab-mA1");
  const teamTabMA2 = document.getElementById("team-tab-mA2");

  teamTabMA1.addEventListener("click", () => {
    currentTippTeam = "mA1";
    selectedFanMatchId = null;
    teamTabMA1.classList.add("active");
    teamTabMA2.classList.remove("active");
    loadTippspielTeamView("mA1");
  });

  teamTabMA2.addEventListener("click", () => {
    currentTippTeam = "mA2";
    selectedFanMatchId = null;
    teamTabMA2.classList.add("active");
    teamTabMA1.classList.remove("active");
    loadTippspielTeamView("mA2");
  });

  document.getElementById("tip-submit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const statusEl = document.getElementById("tip-save-status");
    setStatusMessage(statusEl, "");

    if (!currentTippUserProfile || !currentMatchData || !currentMatchData.matchId) return;

    if (currentMatchData.evaluated || Date.now() >= new Date(currentMatchData.kickoff).getTime()) {
      updateCountdownDisplay(currentMatchData.kickoff, Boolean(currentMatchData.evaluated));
      setStatusMessage(statusEl, "Zu spät – das Spiel hat bereits begonnen!", "error");
      return;
    }

    const homeGoals = Number(document.getElementById("tip-home-goals").value);
    const awayGoals = Number(document.getElementById("tip-away-goals").value);
    const topScorer = document.getElementById("tip-scorer-select").value;

    if (!topScorer) {
      setStatusMessage(statusEl, "Bitte wähle einen Top-Torschützen aus.", "error");
      return;
    }

    const saveBtn = document.getElementById("save-tip-btn");
    saveBtn.disabled = true;

    try {
      const tipDocId = `${currentMatchData.matchId}_${currentTippUserProfile.uid}`;
      await setDoc(doc(db, "tippspiel_tips", tipDocId), {
        matchId: currentMatchData.matchId,
        teamKey: currentTippTeam,
        uid: currentTippUserProfile.uid,
        username: currentTippUserProfile.username,
        homeGoals,
        awayGoals,
        topScorer,
        pointsEarned: null,
        updatedAt: serverTimestamp()
      });

      setStatusMessage(statusEl, "Tipp gespeichert! Viel Glück 🎯", "success");
      await renderSelectedFanMatch(currentTippTeam, currentMatchData);
    } catch (err) {
      console.error("Fehler beim Speichern des Tipps:", err);
      setStatusMessage(statusEl, "Tipp konnte nicht gespeichert werden.", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });
}
