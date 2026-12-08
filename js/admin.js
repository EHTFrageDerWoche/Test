import { collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, doc, query, where, serverTimestamp, increment } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  db, auth, secondaryAuth, TIPP_SESSION_STORAGE_KEY, MAX_VOTING_ITEMS,
  DEFAULT_HANDBALLNET_URLS, DEFAULT_ROSTERS, containsOffensiveLanguage,
  isSuperAdminUser, getAdminRoleInfo, isValidEmailFormat,
  formatGermanKickoff, fetchTeamMatches, setStatusMessage
} from "./firebase.js";
import { updateVotingButtonLabels } from "./voting.js";

let allAdminTippUsers = [];
let currentSelectedFdwIds = [];
let currentSelectedChallengeIds = [];

// ==========================================
// 1. FRAGEN & VOTINGS MODERIEREN
// ==========================================
function sortItems(items, mode) {
  return [...items].sort((a, b) => {
    const timeA = a.data.createdAt ? a.data.createdAt.toMillis() : 0;
    const timeB = b.data.createdAt ? b.data.createdAt.toMillis() : 0;

    if (mode === "newest") return timeB - timeA;

    const prioA = a.data.priority ?? 2;
    const prioB = b.data.priority ?? 2;
    if (prioA !== prioB) return prioA - prioB;

    const orderA = a.data.manualOrder ?? 0;
    const orderB = b.data.manualOrder ?? 0;
    if (orderA !== orderB) return orderA - orderB;

    return timeB - timeA;
  });
}

async function moveItem(items, index, direction) {
  const targetIndex = index + direction;
  if (targetIndex < 0 || targetIndex >= items.length) return;

  const updated = [...items];
  const movedItem = updated[index];
  const neighborItem = updated[targetIndex];

  movedItem.data.priority = neighborItem.data.priority ?? 2;
  updated.splice(index, 1);
  updated.splice(targetIndex, 0, movedItem);

  await Promise.all(
    updated.map((item, idx) =>
      updateDoc(doc(db, "fragen", item.id), {
        priority: item.data.priority ?? 2,
        manualOrder: (idx + 1) * 10
      })
    )
  );
  await loadAdminQuestions();
}

function createAdminCard(item, index, listItems, sortMode, supportsVoting, selectedCategoryCount) {
  const data = item.data;
  const prio = data.priority ?? 2;
  const votes = Number(data.votes) || 0;
  const isSelectedForVoting = supportsVoting && Boolean(data.selected);
  const isFlagged = Boolean(data.flagged) || containsOffensiveLanguage(data.text) || containsOffensiveLanguage(data.author);

  const card = document.createElement("div");
  card.className = "question-card"
    + (prio === 1 ? " prio-high" : "")
    + (prio === 3 ? " prio-low" : "")
    + (isSelectedForVoting ? " selected" : "")
    + (isFlagged ? " flagged" : "");

  if (isFlagged || prio === 1 || isSelectedForVoting) {
    const badges = document.createElement("div");
    badges.className = "badges-row";
    if (isFlagged) {
      const warning = document.createElement("span");
      warning.className = "flag-warning";
      warning.textContent = "⚠️ Anstößige Sprache erkannt";
      badges.appendChild(warning);
    }
    if (prio === 1) {
      const prioBadge = document.createElement("span");
      prioBadge.className = "prio-badge-high";
      prioBadge.textContent = "★ Hohe Wichtigkeit";
      badges.appendChild(prioBadge);
    }
    if (isSelectedForVoting) {
      const votesBadge = document.createElement("span");
      votesBadge.className = "votes-badge-admin";
      votesBadge.textContent = `✓ Im Voting (${votes === 1 ? "1 Stimme" : `${votes} Stimmen`})`;
      badges.appendChild(votesBadge);
    }
    card.appendChild(badges);
  }

  const meta = document.createElement("div");
  meta.className = "meta";
  const dateStr = data.createdAt ? data.createdAt.toDate().toLocaleString("de-DE") : "Gerade eben";
  meta.textContent = `Von: ${data.author} • ${dateStr}`;

  const body = document.createElement("div");
  body.className = "question-text";
  body.textContent = data.text;

  const actions = document.createElement("div");
  actions.className = "actions";

  const prioSelect = document.createElement("select");
  prioSelect.className = "prio-select";
  prioSelect.setAttribute("aria-label", "Wichtigkeit wählen");
  [
    { val: 1, label: "Wichtigkeit: Hoch" },
    { val: 2, label: "Wichtigkeit: Normal" },
    { val: 3, label: "Wichtigkeit: Niedrig" }
  ].forEach((optData) => {
    const opt = document.createElement("option");
    opt.value = String(optData.val);
    opt.textContent = optData.label;
    opt.selected = prio === optData.val;
    prioSelect.appendChild(opt);
  });

  prioSelect.addEventListener("change", async (e) => {
    await updateDoc(doc(db, "fragen", item.id), {
      priority: Number(e.target.value),
      manualOrder: 0
    });
    await loadAdminQuestions();
  });
  actions.appendChild(prioSelect);

  if (sortMode === "priority") {
    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "move-btn";
    upBtn.textContent = "↑";
    upBtn.title = "Nach oben verschieben";
    upBtn.disabled = index === 0;
    upBtn.addEventListener("click", () => moveItem(listItems, index, -1));

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "move-btn";
    downBtn.textContent = "↓";
    downBtn.title = "Nach unten verschieben";
    downBtn.disabled = index === listItems.length - 1;
    downBtn.addEventListener("click", () => moveItem(listItems, index, 1));

    actions.append(upBtn, downBtn);
  }

  const spacer = document.createElement("div");
  spacer.className = "actions-spacer";
  actions.appendChild(spacer);

  if (supportsVoting) {
    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "select-btn";

    if (isSelectedForVoting) {
      selectBtn.textContent = "Aus Voting entfernen";
      selectBtn.addEventListener("click", async () => {
        await updateDoc(doc(db, "fragen", item.id), { selected: false });
        await loadAdminQuestions();
      });
    } else if (selectedCategoryCount >= MAX_VOTING_ITEMS) {
      selectBtn.textContent = "Max. 15 erreicht";
      selectBtn.disabled = true;
    } else {
      selectBtn.textContent = "Für Voting auswählen";
      selectBtn.addEventListener("click", async () => {
        if (selectedCategoryCount >= MAX_VOTING_ITEMS) return;
        await updateDoc(doc(db, "fragen", item.id), {
          selected: true,
          votes: Number(data.votes) || 0
        });
        await loadAdminQuestions();
      });
    }
    actions.appendChild(selectBtn);
  }

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "danger";
  delBtn.textContent = "Löschen";
  delBtn.addEventListener("click", async () => {
    if (!confirm("Möchtest du diesen Eintrag wirklich endgültig löschen?")) return;
    await deleteDoc(doc(db, "fragen", item.id));
    await loadAdminQuestions();
  });

  actions.appendChild(delBtn);
  card.append(meta, body, actions);
  return card;
}

export async function loadAdminQuestions() {
  const listFdw = document.getElementById("list-fdw");
  const listChallenge = document.getElementById("list-challenge");
  const listCommunity = document.getElementById("list-community");

  const countFdw = document.getElementById("count-fdw");
  const countChallenge = document.getElementById("count-challenge");
  const countCommunity = document.getElementById("count-community");

  const votingFdwCountEl = document.getElementById("voting-fdw-selection-count");
  const votingChallengeCountEl = document.getElementById("voting-challenge-selection-count");
  const sortMode = document.getElementById("sort-mode").value;

  try {
    const snapshot = await getDocs(collection(db, "fragen"));
    const fdwItems = [];
    const challengeItems = [];
    const communityItems = [];

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const entry = { id: docSnap.id, data };
      if (data.category === "challenge") challengeItems.push(entry);
      else if (data.category === "community") communityItems.push(entry);
      else fdwItems.push(entry);
    });

    const sortedFdw = sortItems(fdwItems, sortMode);
    const sortedChallenge = sortItems(challengeItems, sortMode);
    const sortedCommunity = sortItems(communityItems, sortMode);

    const selectedFdw = sortedFdw.filter((item) => Boolean(item.data.selected));
    const selectedChallenge = sortedChallenge.filter((item) => Boolean(item.data.selected));

    currentSelectedFdwIds = selectedFdw.map((item) => item.id);
    currentSelectedChallengeIds = selectedChallenge.map((item) => item.id);

    countFdw.textContent = sortedFdw.length;
    countChallenge.textContent = sortedChallenge.length;
    countCommunity.textContent = sortedCommunity.length;

    votingFdwCountEl.textContent = `Voting-Auswahl: ${selectedFdw.length} / ${MAX_VOTING_ITEMS}`;
    votingChallengeCountEl.textContent = `Voting-Auswahl: ${selectedChallenge.length} / ${MAX_VOTING_ITEMS}`;

    const renderList = (container, items, emptyText, supportsVoting, selectedCount) => {
      container.innerHTML = "";
      if (items.length === 0) {
        const emptyP = document.createElement("p");
        emptyP.className = "empty-hint";
        emptyP.textContent = emptyText;
        container.appendChild(emptyP);
        return;
      }
      items.forEach((item, idx) => {
        container.appendChild(createAdminCard(item, idx, items, sortMode, supportsVoting, selectedCount));
      });
    };

    renderList(listFdw, sortedFdw, "Noch keine Fragen der Woche vorhanden.", true, selectedFdw.length);
    renderList(listChallenge, sortedChallenge, "Noch keine Challenge-Ideen vorhanden.", true, selectedChallenge.length);
    renderList(listCommunity, sortedCommunity, "Noch keine Community-Fragen vorhanden.", false, 0);
  } catch (err) {
    console.error("Fehler beim Laden der Fragen:", err);
    listFdw.innerHTML = "";
    const errP = document.createElement("p");
    errP.className = "empty-hint text-error";
    errP.textContent = "Fehler beim Laden der Fragen.";
    listFdw.appendChild(errP);
    listChallenge.innerHTML = "";
    listCommunity.innerHTML = "";
  }
}

// ==========================================
// 2. TIPPSPIEL-SPIELE, AUSWERTUNG & TEILNEHMER
// ==========================================
function renderRosterGridInto(gridEl, countEl, teamKey, activePlayersList = null) {
  gridEl.innerHTML = "";
  const standardRoster = DEFAULT_ROSTERS[teamKey] || [];
  const hasCustomActive = Array.isArray(activePlayersList) && activePlayersList.length > 0;
  const activeSet = hasCustomActive ? new Set(activePlayersList) : new Set(standardRoster);

  const updateCount = () => {
    const allBoxes = gridEl.querySelectorAll('input[type="checkbox"]');
    const checkedCount = Array.from(allBoxes).filter((cb) => cb.checked).length;
    if (countEl) countEl.textContent = `${checkedCount} / ${allBoxes.length} Spieler aktiv`;
  };

  const appendPlayerItem = (playerName, isChecked, isCustom) => {
    const label = document.createElement("label");
    label.className = "roster-check-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = playerName;
    cb.checked = isChecked;
    cb.addEventListener("change", updateCount);

    const nameSpan = document.createElement("span");
    nameSpan.className = "roster-player-name";
    nameSpan.textContent = playerName;
    nameSpan.title = playerName;
    label.append(cb, nameSpan);

    if (isCustom) {
      const badge = document.createElement("span");
      badge.className = "roster-custom-tag";
      badge.textContent = "Neu";
      label.appendChild(badge);
    }
    gridEl.appendChild(label);
  };

  standardRoster.forEach((player) => appendPlayerItem(player, activeSet.has(player), false));

  if (hasCustomActive) {
    const standardLower = new Set(standardRoster.map((p) => p.toLowerCase()));
    activePlayersList.forEach((player) => {
      if (!standardLower.has(player.toLowerCase())) {
        appendPlayerItem(player, true, true);
      }
    });
  }

  updateCount();
}

function addPlayerToGrid(gridEl, inputEl, countEl) {
  const name = inputEl.value.trim();
  if (!name) return;
  const existing = Array.from(gridEl.querySelectorAll('input[type="checkbox"]')).find(
    (cb) => cb.value.toLowerCase() === name.toLowerCase()
  );

  if (existing) {
    existing.checked = true;
  } else {
    const label = document.createElement("label");
    label.className = "roster-check-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = name;
    cb.checked = true;
    cb.addEventListener("change", () => {
      const allBoxes = gridEl.querySelectorAll('input[type="checkbox"]');
      const checkedCount = Array.from(allBoxes).filter((c) => c.checked).length;
      if (countEl) countEl.textContent = `${checkedCount} / ${allBoxes.length} Spieler aktiv`;
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "roster-player-name";
    nameSpan.textContent = name;
    nameSpan.title = name;

    const badge = document.createElement("span");
    badge.className = "roster-custom-tag";
    badge.textContent = "Neu";

    label.append(cb, nameSpan, badge);
    gridEl.appendChild(label);
    gridEl.scrollTop = gridEl.scrollHeight;
  }

  const allBoxes = gridEl.querySelectorAll('input[type="checkbox"]');
  const checkedCount = Array.from(allBoxes).filter((c) => c.checked).length;
  if (countEl) countEl.textContent = `${checkedCount} / ${allBoxes.length} Spieler aktiv`;
  inputEl.value = "";
}

function resetAdminUploadForm(teamKey) {
  document.getElementById(`admin-opp-${teamKey}`).value = "";
  document.getElementById(`admin-home-${teamKey}`).value = "true";
  document.getElementById(`admin-kickoff-${teamKey}`).value = "";
  document.getElementById(`admin-url-${teamKey}`).value = DEFAULT_HANDBALLNET_URLS[teamKey];
  document.getElementById(`admin-new-player-${teamKey}`).value = "";
  renderRosterGridInto(
    document.getElementById(`admin-roster-grid-${teamKey}`),
    document.getElementById(`admin-roster-count-${teamKey}`),
    teamKey,
    null
  );
}

async function renderAdminUploadedGamesList(teamKey) {
  const listEl = document.getElementById(`admin-games-list-${teamKey}`);
  const countEl = document.getElementById(`admin-games-count-${teamKey}`);
  const teamLabel = teamKey === "mA1" ? "EHT mA1" : "EHT mA2";

  listEl.innerHTML = "";
  const loadingP = document.createElement("p");
  loadingP.className = "empty-hint";
  loadingP.textContent = "Lade Spiele...";
  listEl.appendChild(loadingP);

  const matches = await fetchTeamMatches(teamKey);
  countEl.textContent = matches.length;
  listEl.innerHTML = "";

  if (matches.length === 0) {
    const emptyP = document.createElement("p");
    emptyP.className = "empty-hint";
    emptyP.textContent = "Noch keine Spiele für dieses Team hochgeladen.";
    listEl.appendChild(emptyP);
    return;
  }

  matches.forEach((game) => {
    const card = document.createElement("div");
    card.className = "admin-game-card";

    const isHome = Boolean(game.isHome);
    const homeName = isHome ? teamLabel : game.opponent;
    const awayName = isHome ? game.opponent : teamLabel;
    const players = Array.isArray(game.players) ? game.players : [];
    const kickoffMs = new Date(game.kickoff || 0).getTime();
    const isPast = kickoffMs <= Date.now();

    let badgeClass = "open";
    let badgeText = "🟢 Offen für Tipps";
    if (game.evaluated) {
      badgeClass = "evaluated";
      badgeText = `✅ Ausgewertet (${game.finalHomeGoals} : ${game.finalAwayGoals})`;
    } else if (isPast) {
      badgeClass = "locked";
      badgeText = "🔒 Wartet auf Auswertung";
    }

    const topRow = document.createElement("div");
    topRow.className = "admin-game-top";

    const infoDiv = document.createElement("div");
    infoDiv.className = "admin-game-info";

    const titleDiv = document.createElement("div");
    titleDiv.className = "admin-game-title";
    titleDiv.textContent = `${homeName} vs. ${awayName}`;

    const metaDiv = document.createElement("div");
    metaDiv.className = "admin-game-meta";
    metaDiv.textContent = `${formatGermanKickoff(game.kickoff)} • ${players.length} Spieler`;

    const statusBadge = document.createElement("span");
    statusBadge.className = `admin-game-badge ${badgeClass}`;
    statusBadge.textContent = badgeText;

    infoDiv.append(titleDiv, metaDiv, statusBadge);

    const editToggleBtn = document.createElement("button");
    editToggleBtn.type = "button";
    editToggleBtn.className = "edit-game-btn";
    editToggleBtn.textContent = "✏️ Bearbeiten";

    topRow.append(infoDiv, editToggleBtn);
    card.appendChild(topRow);

    const drawer = document.createElement("div");
    drawer.className = "admin-game-drawer hidden";

    const oppLabel = document.createElement("label");
    oppLabel.className = "field-label";
    oppLabel.textContent = "Gegner";
    const oppInput = document.createElement("input");
    oppInput.type = "text";
    oppInput.value = game.opponent || "";

    const twoCol = document.createElement("div");
    twoCol.className = "two-col-grid";

    const homeWrap = document.createElement("div");
    const homeLabel = document.createElement("label");
    homeLabel.className = "field-label";
    homeLabel.textContent = "Spielort";
    const homeSelect = document.createElement("select");
    homeSelect.className = "styled-select";

    const optHome = document.createElement("option");
    optHome.value = "true";
    optHome.textContent = `Heimspiel (${teamLabel} vs. Gegner)`;
    optHome.selected = isHome;

    const optAway = document.createElement("option");
    optAway.value = "false";
    optAway.textContent = `Auswärtsspiel (Gegner vs. ${teamLabel})`;
    optAway.selected = !isHome;

    homeSelect.append(optHome, optAway);
    homeWrap.append(homeLabel, homeSelect);

    const kickWrap = document.createElement("div");
    const kickLabel = document.createElement("label");
    kickLabel.className = "field-label";
    kickLabel.textContent = "Anwurf (Datum & Uhrzeit)";
    const kickInput = document.createElement("input");
    kickInput.type = "datetime-local";
    kickInput.value = game.kickoff || "";
    kickWrap.append(kickLabel, kickInput);

    twoCol.append(homeWrap, kickWrap);

    const urlLabel = document.createElement("label");
    urlLabel.className = "field-label";
    urlLabel.textContent = "handball.net Link";
    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.value = game.handballNetUrl || DEFAULT_HANDBALLNET_URLS[teamKey];

    const rosterLabel = document.createElement("label");
    rosterLabel.className = "field-label";
    rosterLabel.textContent = "Kader bearbeiten";
    const rosterPanel = document.createElement("div");
    rosterPanel.className = "roster-admin-panel";

    const rosterHeader = document.createElement("div");
    rosterHeader.className = "roster-panel-header";
    const rosterCountSpan = document.createElement("span");
    const resetRosterMiniBtn = document.createElement("button");
    resetRosterMiniBtn.type = "button";
    resetRosterMiniBtn.className = "mini-pill-btn blue-outline";
    resetRosterMiniBtn.textContent = "Standard-Kader laden";
    rosterHeader.append(rosterCountSpan, resetRosterMiniBtn);

    const rosterGrid = document.createElement("div");
    rosterGrid.className = "roster-checkbox-grid";
    renderRosterGridInto(rosterGrid, rosterCountSpan, teamKey, players);

    resetRosterMiniBtn.addEventListener("click", () => {
      renderRosterGridInto(rosterGrid, rosterCountSpan, teamKey, null);
    });

    const addRow = document.createElement("div");
    addRow.className = "add-player-row";
    const newPlayerInput = document.createElement("input");
    newPlayerInput.type = "text";
    newPlayerInput.placeholder = "Spieler hinzufügen...";
    const addPlayerBtn = document.createElement("button");
    addPlayerBtn.type = "button";
    addPlayerBtn.className = "add-player-btn";
    addPlayerBtn.textContent = "+ Hinzufügen";
    addPlayerBtn.addEventListener("click", () => addPlayerToGrid(rosterGrid, newPlayerInput, rosterCountSpan));
    newPlayerInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addPlayerToGrid(rosterGrid, newPlayerInput, rosterCountSpan);
      }
    });
    addRow.append(newPlayerInput, addPlayerBtn);
    rosterPanel.append(rosterHeader, rosterGrid, addRow);

    const saveEditBtn = document.createElement("button");
    saveEditBtn.type = "button";
    saveEditBtn.textContent = "Änderungen speichern 💾";

    // Auswertung
    const evalBox = document.createElement("div");
    evalBox.className = "admin-drawer-subbox";

    const evalTitle = document.createElement("label");
    evalTitle.className = "field-label";
    evalTitle.textContent = "Spiel auswerten (Endergebnis & Top-Torschütze)";

    const resGrid = document.createElement("div");
    resGrid.className = "two-col-grid";

    const resHomeWrap = document.createElement("div");
    const resHomeLbl = document.createElement("label");
    resHomeLbl.className = "field-label text-xs-label";
    resHomeLbl.textContent = "Tore Heim";
    const resHomeInp = document.createElement("input");
    resHomeInp.type = "number";
    resHomeInp.min = "0";
    resHomeInp.max = "99";
    resHomeInp.placeholder = "0";
    resHomeInp.value = (game.finalHomeGoals !== null && game.finalHomeGoals !== undefined) ? game.finalHomeGoals : "";
    resHomeWrap.append(resHomeLbl, resHomeInp);

    const resAwayWrap = document.createElement("div");
    const resAwayLbl = document.createElement("label");
    resAwayLbl.className = "field-label text-xs-label";
    resAwayLbl.textContent = "Tore Gast";
    const resAwayInp = document.createElement("input");
    resAwayInp.type = "number";
    resAwayInp.min = "0";
    resAwayInp.max = "99";
    resAwayInp.placeholder = "0";
    resAwayInp.value = (game.finalAwayGoals !== null && game.finalAwayGoals !== undefined) ? game.finalAwayGoals : "";
    resAwayWrap.append(resAwayLbl, resAwayInp);

    resGrid.append(resHomeWrap, resAwayWrap);

    const scorersLbl = document.createElement("label");
    scorersLbl.className = "field-label text-xs-label";
    scorersLbl.textContent = "Spieler mit den meisten EHT-Toren anhaken:";

    const scorersGrid = document.createElement("div");
    scorersGrid.className = "scorer-checkbox-grid";
    const savedScorers = Array.isArray(game.actualTopScorers) ? game.actualTopScorers : [];
    const evalRosterList = players.length > 0 ? players : (DEFAULT_ROSTERS[teamKey] || []);
    evalRosterList.forEach((p) => {
      const sLbl = document.createElement("label");
      sLbl.className = "scorer-check-item";
      const sCb = document.createElement("input");
      sCb.type = "checkbox";
      sCb.value = p;
      sCb.checked = savedScorers.includes(p);
      const sSpan = document.createElement("span");
      sSpan.textContent = p;
      sLbl.append(sCb, sSpan);
      scorersGrid.appendChild(sLbl);
    });

    const evalBtn = document.createElement("button");
    evalBtn.type = "button";
    evalBtn.className = "select-btn btn-full-sm";
    evalBtn.textContent = "Auswerten & Punkte vergeben 🏆";

    evalBox.append(evalTitle, resGrid, scorersLbl, scorersGrid, evalBtn);

    const bottomActions = document.createElement("div");
    bottomActions.className = "admin-drawer-actions";

    const deleteGameBtn = document.createElement("button");
    deleteGameBtn.type = "button";
    deleteGameBtn.className = "danger";
    deleteGameBtn.textContent = "Spiel löschen 🗑️";

    const closeDrawerBtn = document.createElement("button");
    closeDrawerBtn.type = "button";
    closeDrawerBtn.className = "secondary mt-0";
    closeDrawerBtn.textContent = "Schließen";

    bottomActions.append(deleteGameBtn, closeDrawerBtn);

    const cardStatusMsg = document.createElement("p");
    cardStatusMsg.className = "status-msg";

    drawer.append(
      oppLabel, oppInput, twoCol, urlLabel, urlInput,
      rosterLabel, rosterPanel, saveEditBtn, evalBox, bottomActions, cardStatusMsg
    );
    card.appendChild(drawer);

    editToggleBtn.addEventListener("click", () => {
      const isHidden = drawer.classList.contains("hidden");
      drawer.classList.toggle("hidden", !isHidden);
      card.classList.toggle("editing", isHidden);
      editToggleBtn.textContent = isHidden ? "✕ Schließen" : "✏️ Bearbeiten";
    });

    closeDrawerBtn.addEventListener("click", () => {
      drawer.classList.add("hidden");
      card.classList.remove("editing");
      editToggleBtn.textContent = "✏️ Bearbeiten";
    });

    saveEditBtn.addEventListener("click", async () => {
      const updatedOpp = oppInput.value.trim();
      const updatedIsHome = homeSelect.value === "true";
      const updatedKickoff = kickInput.value;
      const rawUrl = urlInput.value.trim();
      const updatedUrl = (rawUrl && rawUrl !== "https://www.handball.net") ? rawUrl : DEFAULT_HANDBALLNET_URLS[teamKey];
      const checkedPlayers = Array.from(rosterGrid.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value);

      if (!updatedOpp || !updatedKickoff || checkedPlayers.length === 0) {
        setStatusMessage(cardStatusMsg, "Bitte Gegner, Anwurf und mindestens einen Spieler angeben.", "error");
        return;
      }

      saveEditBtn.disabled = true;
      try {
        await updateDoc(doc(db, "tippspiel_matches", game.docId), {
          opponent: updatedOpp,
          isHome: updatedIsHome,
          kickoff: updatedKickoff,
          handballNetUrl: updatedUrl,
          players: checkedPlayers,
          updatedAt: serverTimestamp()
        });
        await renderAdminUploadedGamesList(teamKey);
      } catch (err) {
        console.error("Fehler beim Speichern der Spiel-Änderungen:", err);
        setStatusMessage(cardStatusMsg, "Änderungen konnten nicht gespeichert werden.", "error");
        saveEditBtn.disabled = false;
      }
    });

    evalBtn.addEventListener("click", async () => {
      if (resHomeInp.value === "" || resAwayInp.value === "") {
        setStatusMessage(cardStatusMsg, "Bitte beide Endergebnisse eintragen.", "error");
        return;
      }

      const actualHome = Number(resHomeInp.value);
      const actualAway = Number(resAwayInp.value);
      const actualTopScorers = Array.from(scorersGrid.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value);
      const pointsField = teamKey === "mA1" ? "points_mA1" : "points_mA2";

      evalBtn.disabled = true;
      try {
        const tipsSnap = await getDocs(query(collection(db, "tippspiel_tips"), where("matchId", "==", game.matchId)));
        const actualDiff = actualHome - actualAway;
        const actualOutcome = Math.sign(actualDiff);

        for (const tipDoc of tipsSnap.docs) {
          const tip = tipDoc.data();
          let points = 0;
          const tipHome = Number(tip.homeGoals);
          const tipAway = Number(tip.awayGoals);
          const tipDiff = tipHome - tipAway;
          const tipOutcome = Math.sign(tipDiff);

          if (tipHome === actualHome && tipAway === actualAway) points += 5;
          else if (tipDiff === actualDiff) points += 3;
          else if (tipOutcome === actualOutcome) points += 2;

          if (actualTopScorers.includes(tip.topScorer)) points += 3;

          const previousPoints = typeof tip.pointsEarned === "number" ? tip.pointsEarned : 0;
          const delta = points - previousPoints;

          await updateDoc(tipDoc.ref, { pointsEarned: points });
          if (delta !== 0 && tip.uid) {
            const userRef = doc(db, "tippspiel_users", tip.uid);
            const uSnap = await getDoc(userRef);
            if (uSnap.exists()) {
              await updateDoc(userRef, { [pointsField]: increment(delta) });
            }
          }
        }

        await updateDoc(doc(db, "tippspiel_matches", game.docId), {
          evaluated: true,
          finalHomeGoals: actualHome,
          finalAwayGoals: actualAway,
          actualTopScorers
        });

        await renderAdminUploadedGamesList(teamKey);
        await loadAdminTippspielUsers();
      } catch (err) {
        console.error("Fehler bei der Spielauswertung:", err);
        setStatusMessage(cardStatusMsg, "Fehler bei der Auswertung.", "error");
        evalBtn.disabled = false;
      }
    });

    deleteGameBtn.addEventListener("click", async () => {
      if (!confirm(`Möchtest du das Spiel „${homeName} vs. ${awayName}“ wirklich löschen?`)) return;
      try {
        await deleteDoc(doc(db, "tippspiel_matches", game.docId));
        await renderAdminUploadedGamesList(teamKey);
      } catch (err) {
        console.error("Fehler beim Löschen des Spiels:", err);
        setStatusMessage(cardStatusMsg, "Spiel konnte nicht gelöscht werden.", "error");
      }
    });

    listEl.appendChild(card);
  });
}

function renderAdminTippspielUsersList() {
  const listEl = document.getElementById("admin-tipp-users-list");
  const countEl = document.getElementById("admin-tipp-users-count");
  const msgEl = document.getElementById("admin-users-msg");
  const searchInput = document.getElementById("admin-tipp-user-search");
  if (!listEl || !countEl) return;

  const filterTerm = (searchInput ? searchInput.value : "").trim().toLowerCase();
  const filteredUsers = filterTerm
    ? allAdminTippUsers.filter((u) => u.username.toLowerCase().includes(filterTerm))
    : allAdminTippUsers;

  countEl.textContent = `${allAdminTippUsers.length} Teilnehmer`;
  listEl.innerHTML = "";

  if (allAdminTippUsers.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-hint";
    p.textContent = "Noch keine Teilnehmer registriert.";
    listEl.appendChild(p);
    return;
  }

  if (filteredUsers.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-hint";
    p.textContent = "Kein Teilnehmer mit diesem Namen gefunden.";
    listEl.appendChild(p);
    return;
  }

  const currentAdminUid = auth.currentUser ? auth.currentUser.uid : null;

  filteredUsers.forEach((u) => {
    const row = document.createElement("div");
    row.className = "admin-user-item";

    const info = document.createElement("div");
    info.className = "admin-user-info";

    const nameRow = document.createElement("div");
    nameRow.className = "admin-user-name-row";

    const nameSpan = document.createElement("span");
    nameSpan.className = "admin-user-name";
    nameSpan.textContent = `@${u.username}`;
    nameRow.appendChild(nameSpan);

    if (u.hasRecoveryEmail) {
      const emailBadge = document.createElement("span");
      emailBadge.className = "admin-user-badge";
      emailBadge.textContent = "✉️ E-Mail";
      nameRow.appendChild(emailBadge);
    }

    const metaDiv = document.createElement("div");
    metaDiv.className = "admin-user-meta";
    metaDiv.textContent = `mA1: ${u.points_mA1} Pkt. • mA2: ${u.points_mA2} Pkt.`;

    info.append(nameRow, metaDiv);
    row.appendChild(info);

    if (u.uid === currentAdminUid) {
      const selfBtn = document.createElement("button");
      selfBtn.type = "button";
      selfBtn.className = "mini-pill-btn";
      selfBtn.textContent = "Dein Konto";
      selfBtn.disabled = true;
      row.appendChild(selfBtn);
    } else {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "danger";
      removeBtn.textContent = "Entfernen";
      removeBtn.addEventListener("click", async () => {
        if (!confirm(`Möchtest du den Teilnehmer „${u.username}“ sowie alle seine abgegebenen Tipps wirklich unwiderruflich entfernen?`)) {
          return;
        }

        removeBtn.disabled = true;
        removeBtn.textContent = "Entfernt...";
        setStatusMessage(msgEl, "");

        try {
          const tipsQ = query(collection(db, "tippspiel_tips"), where("uid", "==", u.uid));
          const tipsSnap = await getDocs(tipsQ);
          await Promise.all(tipsSnap.docs.map((tipDoc) => deleteDoc(tipDoc.ref)));
          await deleteDoc(doc(db, "tippspiel_users", u.uid));

          setStatusMessage(
            msgEl,
            `Teilnehmer „${u.username}“ und ${tipsSnap.size} ${tipsSnap.size === 1 ? "Tipp" : "Tipps"} wurden entfernt.`,
            "success"
          );
          await loadAdminTippspielUsers();
        } catch (err) {
          console.error("Fehler beim Entfernen des Teilnehmers:", err);
          removeBtn.disabled = false;
          removeBtn.textContent = "Entfernen";
          setStatusMessage(msgEl, "Fehler beim Entfernen des Teilnehmers.", "error");
        }
      });
      row.appendChild(removeBtn);
    }

    listEl.appendChild(row);
  });
}

async function loadAdminTippspielUsers() {
  const listEl = document.getElementById("admin-tipp-users-list");
  if (!listEl) return;

  try {
    const usersSnap = await getDocs(collection(db, "tippspiel_users"));
    const users = [];
    usersSnap.forEach((docSnap) => {
      const data = docSnap.data();
      users.push({
        uid: docSnap.id,
        username: data.username || "Fan",
        hasRecoveryEmail: Boolean(data.hasRecoveryEmail),
        points_mA1: Number(data.points_mA1) || 0,
        points_mA2: Number(data.points_mA2) || 0
      });
    });

    users.sort((a, b) => a.username.localeCompare(b.username, "de"));
    allAdminTippUsers = users;
    renderAdminTippspielUsersList();
  } catch (err) {
    console.error("Teilnehmer konnten nicht geladen werden:", err);
    listEl.innerHTML = "";
    const p = document.createElement("p");
    p.className = "empty-hint text-error";
    p.textContent = "Teilnehmer konnten nicht geladen werden.";
    listEl.appendChild(p);
  }
}

export async function loadAdminTippspielForms() {
  for (const teamKey of ["mA1", "mA2"]) {
    resetAdminUploadForm(teamKey);
    await renderAdminUploadedGamesList(teamKey);
  }
  await loadAdminTippspielUsers();
}

// ==========================================
// 3. CO-ADMIN-VERWALTUNG (NUR HAUPT-ADMIN)
// ==========================================
export async function loadAdminAccountsList() {
  const listEl = document.getElementById("admin-accounts-list");
  const countEl = document.getElementById("admin-accounts-count");
  if (!listEl || !countEl) return;

  if (!isSuperAdminUser(auth.currentUser)) {
    listEl.innerHTML = "";
    return;
  }

  try {
    const snap = await getDocs(collection(db, "admins"));
    const superEmailLower = (auth.currentUser.email || "").toLowerCase();
    const coAdmins = [];

    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const email = (data.email || docSnap.id).toLowerCase();
      if (email !== superEmailLower) {
        coAdmins.push({
          id: docSnap.id,
          email,
          name: data.name || email.split("@")[0]
        });
      }
    });

    coAdmins.sort((a, b) => a.name.localeCompare(b.name, "de"));
    countEl.textContent = `${coAdmins.length + 1} ${coAdmins.length === 0 ? "Admin" : "Admins"}`;
    listEl.innerHTML = "";

    // Haupt-Admin Karte per DOM-APIs aufbauen
    const superRow = document.createElement("div");
    superRow.className = "admin-user-item";

    const superInfo = document.createElement("div");
    superInfo.className = "admin-user-info";

    const superNameRow = document.createElement("div");
    superNameRow.className = "admin-user-name-row";

    const superNameSpan = document.createElement("span");
    superNameSpan.className = "admin-user-name";
    superNameSpan.textContent = "Noah Elias Hoppe";

    const superBadge = document.createElement("span");
    superBadge.className = "admin-user-badge super-admin-tag";
    superBadge.textContent = "Haupt-Admin";

    superNameRow.append(superNameSpan, superBadge);

    const superMeta = document.createElement("div");
    superMeta.className = "admin-user-meta";
    superMeta.textContent = `${auth.currentUser.email || "Haupt-Admin-Konto"} • Vollzugriff`;

    superInfo.append(superNameRow, superMeta);
    superRow.appendChild(superInfo);
    listEl.appendChild(superRow);

    coAdmins.forEach((adminItem) => {
      const row = document.createElement("div");
      row.className = "admin-user-item";

      const info = document.createElement("div");
      info.className = "admin-user-info";

      const nameRow = document.createElement("div");
      nameRow.className = "admin-user-name-row";

      const nameSpan = document.createElement("span");
      nameSpan.className = "admin-user-name";
      nameSpan.textContent = adminItem.name;

      const badge = document.createElement("span");
      badge.className = "admin-user-badge admin-tag";
      badge.textContent = "Admin";

      nameRow.append(nameSpan, badge);

      const metaDiv = document.createElement("div");
      metaDiv.className = "admin-user-meta";
      metaDiv.textContent = `${adminItem.email} • Kann keine Admins verwalten`;

      info.append(nameRow, metaDiv);

      const revokeBtn = document.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "danger";
      revokeBtn.textContent = "Entfernen";
      revokeBtn.addEventListener("click", async () => {
        if (!isSuperAdminUser(auth.currentUser)) return;
        if (!confirm(`Möchtest du „${adminItem.email}“ die Admin-Rechte wirklich entziehen?`)) return;

        revokeBtn.disabled = true;
        revokeBtn.textContent = "Entfernt...";
        try {
          await deleteDoc(doc(db, "admins", adminItem.id));
          await loadAdminAccountsList();
        } catch (err) {
          console.error("Fehler beim Entfernen des Admins:", err);
          revokeBtn.disabled = false;
          revokeBtn.textContent = "Entfernen";
          alert("Fehler beim Entfernen des Admins.");
        }
      });

      row.append(info, revokeBtn);
      listEl.appendChild(row);
    });
  } catch (err) {
    console.error("Admin-Liste konnte nicht geladen werden:", err);
    listEl.innerHTML = "";
    const errP = document.createElement("p");
    errP.className = "empty-hint text-error";
    errP.textContent = "Admin-Liste konnte nicht geladen werden.";
    listEl.appendChild(errP);
  }
}

// ==========================================
// 4. ADMIN-NAVIGATION & INITIALISIERUNG
// ==========================================
export function setActiveAdminTab(tabName) {
  const adminTabQuestions = document.getElementById("admin-tab-questions");
  const adminTabTippspiel = document.getElementById("admin-tab-tippspiel");
  const adminTabAdmins = document.getElementById("admin-tab-admins");

  const adminSecQuestions = document.getElementById("admin-section-questions");
  const adminSecTippspiel = document.getElementById("admin-section-tippspiel");
  const adminSecAdmins = document.getElementById("admin-section-admins");

  adminTabQuestions.classList.remove("active");
  adminTabTippspiel.classList.remove("active");
  adminTabAdmins.classList.remove("active");

  adminSecQuestions.classList.add("hidden");
  adminSecTippspiel.classList.add("hidden");
  adminSecAdmins.classList.add("hidden");

  if (tabName === "tippspiel") {
    adminTabTippspiel.classList.add("active");
    adminSecTippspiel.classList.remove("hidden");
    loadAdminTippspielForms();
  } else if (tabName === "admins" && isSuperAdminUser(auth.currentUser)) {
    adminTabAdmins.classList.add("active");
    adminSecAdmins.classList.remove("hidden");
    loadAdminAccountsList();
  } else {
    adminTabQuestions.classList.add("active");
    adminSecQuestions.classList.remove("hidden");
    loadAdminQuestions();
  }
}

export function openAdminDashboard(isSuperAdmin, showOnlyView) {
  const adminTabsBar = document.getElementById("admin-tabs-bar");
  const adminTabAdmins = document.getElementById("admin-tab-admins");

  if (isSuperAdmin) {
    adminTabAdmins.classList.remove("hidden");
    adminTabsBar.classList.add("three-cols");
  } else {
    adminTabAdmins.classList.add("hidden");
    adminTabsBar.classList.remove("three-cols");
  }
  showOnlyView("admin-view");
  setActiveAdminTab("questions");
}

export async function handleAdminAuthStateChange(user, showOnlyView) {
  const loginView = document.getElementById("login-view");
  const adminView = document.getElementById("admin-view");
  const adminTabsBar = document.getElementById("admin-tabs-bar");
  const adminTabAdmins = document.getElementById("admin-tab-admins");
  const adminSecAdmins = document.getElementById("admin-section-admins");

  const roleInfo = await getAdminRoleInfo(user);

  if (roleInfo.isAdmin) {
    if (!loginView.classList.contains("hidden")) {
      openAdminDashboard(roleInfo.isSuperAdmin, showOnlyView);
    } else if (!adminView.classList.contains("hidden")) {
      if (roleInfo.isSuperAdmin) {
        adminTabAdmins.classList.remove("hidden");
        adminTabsBar.classList.add("three-cols");
      } else {
        adminTabAdmins.classList.add("hidden");
        adminTabsBar.classList.remove("three-cols");
        if (!adminSecAdmins.classList.contains("hidden")) {
          setActiveAdminTab("questions");
        }
      }
    }
  } else if (!adminView.classList.contains("hidden")) {
    updateVotingButtonLabels();
    showOnlyView("home-view");
  }
}

export function initAdminModule(showOnlyView) {
  const loginForm = document.getElementById("login-form");
  if (!loginForm) return;

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("admin-email").value.trim();
    const password = document.getElementById("admin-password").value;
    const loginErrEl = document.getElementById("login-error");
    setStatusMessage(loginErrEl, "");

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const roleInfo = await getAdminRoleInfo(cred.user);
      if (!roleInfo.isAdmin) {
        await signOut(auth);
        setStatusMessage(loginErrEl, "Kein Admin-Konto.", "error");
        return;
      }
      sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
      loginForm.reset();
      openAdminDashboard(roleInfo.isSuperAdmin, showOnlyView);
    } catch (err) {
      setStatusMessage(loginErrEl, "Fehler: " + (err.code || err.message), "error");
    }
  });

  document.getElementById("logout-btn").addEventListener("click", async () => {
    sessionStorage.removeItem(TIPP_SESSION_STORAGE_KEY);
    await signOut(auth);
    updateVotingButtonLabels();
    showOnlyView("home-view");
  });

  document.getElementById("admin-tab-questions").addEventListener("click", () => setActiveAdminTab("questions"));
  document.getElementById("admin-tab-tippspiel").addEventListener("click", () => setActiveAdminTab("tippspiel"));
  document.getElementById("admin-tab-admins").addEventListener("click", () => setActiveAdminTab("admins"));
  document.getElementById("sort-mode").addEventListener("change", () => loadAdminQuestions());

  document.getElementById("reset-voting-fdw-btn").addEventListener("click", async () => {
    if (currentSelectedFdwIds.length === 0) return;
    if (!confirm("Möchtest du wirklich alle ausgewählten Fragen aus dem Voting entfernen und deren Stimmen auf 0 zurücksetzen?")) return;
    const btn = document.getElementById("reset-voting-fdw-btn");
    btn.disabled = true;
    try {
      await Promise.all(currentSelectedFdwIds.map((id) => updateDoc(doc(db, "fragen", id), { selected: false, votes: 0 })));
      await loadAdminQuestions();
    } catch (err) {
      alert("Fehler beim Zurücksetzen der Voting-Auswahl.");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("reset-voting-challenge-btn").addEventListener("click", async () => {
    if (currentSelectedChallengeIds.length === 0) return;
    if (!confirm("Möchtest du wirklich alle ausgewählten Challenge-Ideen aus dem Voting entfernen und deren Stimmen auf 0 zurücksetzen?")) return;
    const btn = document.getElementById("reset-voting-challenge-btn");
    btn.disabled = true;
    try {
      await Promise.all(currentSelectedChallengeIds.map((id) => updateDoc(doc(db, "fragen", id), { selected: false, votes: 0 })));
      await loadAdminQuestions();
    } catch (err) {
      alert("Fehler beim Zurücksetzen der Voting-Auswahl.");
    } finally {
      btn.disabled = false;
    }
  });

  const adminTippUserSearch = document.getElementById("admin-tipp-user-search");
  if (adminTippUserSearch) {
    adminTippUserSearch.addEventListener("input", () => renderAdminTippspielUsersList());
  }

  ["mA1", "mA2"].forEach((teamKey) => {
    const gridEl = document.getElementById(`admin-roster-grid-${teamKey}`);
    const countEl = document.getElementById(`admin-roster-count-${teamKey}`);
    const inputEl = document.getElementById(`admin-new-player-${teamKey}`);

    document.getElementById(`admin-add-player-btn-${teamKey}`).addEventListener("click", () => {
      addPlayerToGrid(gridEl, inputEl, countEl);
    });
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addPlayerToGrid(gridEl, inputEl, countEl);
      }
    });
    document.getElementById(`admin-reset-roster-${teamKey}`).addEventListener("click", () => {
      renderRosterGridInto(gridEl, countEl, teamKey, null);
    });

    document.getElementById(`admin-match-form-${teamKey}`).addEventListener("submit", async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById(`admin-upload-msg-${teamKey}`);
      const opponent = document.getElementById(`admin-opp-${teamKey}`).value.trim();
      const isHome = document.getElementById(`admin-home-${teamKey}`).value === "true";
      const kickoff = document.getElementById(`admin-kickoff-${teamKey}`).value;
      const rawUrl = document.getElementById(`admin-url-${teamKey}`).value.trim();
      const handballNetUrl = (rawUrl && rawUrl !== "https://www.handball.net") ? rawUrl : DEFAULT_HANDBALLNET_URLS[teamKey];
      const players = Array.from(gridEl.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => cb.value);

      if (players.length === 0) {
        setStatusMessage(msgEl, "Bitte mindestens einen Spieler im Kader auswählen.", "error");
        return;
      }

      const newMatchId = `${teamKey}_${Date.now()}`;
      try {
        await setDoc(doc(db, "tippspiel_matches", newMatchId), {
          matchId: newMatchId,
          teamKey,
          opponent,
          isHome,
          kickoff,
          handballNetUrl,
          players,
          evaluated: false,
          finalHomeGoals: null,
          finalAwayGoals: null,
          actualTopScorers: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        resetAdminUploadForm(teamKey);
        setStatusMessage(msgEl, "Spiel hochgeladen! Du kannst direkt das nächste Spiel anlegen oder es unten bearbeiten.", "success");
        await renderAdminUploadedGamesList(teamKey);
      } catch (err) {
        console.error("Fehler beim Hochladen des Spiels:", err);
        setStatusMessage(msgEl, "Fehler beim Hochladen des Spiels.", "error");
      }
    });
  });

  document.getElementById("add-admin-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById("add-admin-msg");
    const submitBtn = document.getElementById("add-admin-submit-btn");
    setStatusMessage(msgEl, "");

    if (!isSuperAdminUser(auth.currentUser)) {
      setStatusMessage(msgEl, "Nur der Haupt-Admin darf neue Admins hinzufügen.", "error");
      return;
    }

    const nameInput = document.getElementById("new-admin-name").value.trim();
    const emailLower = document.getElementById("new-admin-email").value.trim().toLowerCase();
    const password = document.getElementById("new-admin-password").value;

    if (!isValidEmailFormat(emailLower)) {
      setStatusMessage(msgEl, "Bitte gib eine gültige E-Mail-Adresse ein.", "error");
      return;
    }

    if (auth.currentUser && auth.currentUser.email && emailLower === auth.currentUser.email.toLowerCase()) {
      setStatusMessage(msgEl, "Diese E-Mail-Adresse ist bereits der Haupt-Admin.", "error");
      return;
    }

    submitBtn.disabled = true;

    try {
      let createdNewAuthAccount = false;
      try {
        await createUserWithEmailAndPassword(secondaryAuth, emailLower, password);
        await signOut(secondaryAuth);
        createdNewAuthAccount = true;
      } catch (authErr) {
        if (authErr.code === "auth/email-already-in-use") {
          createdNewAuthAccount = false;
        } else if (authErr.code === "auth/weak-password") {
          setStatusMessage(msgEl, "Das Passwort muss mindestens 6 Zeichen lang sein.", "error");
          submitBtn.disabled = false;
          return;
        } else {
          throw authErr;
        }
      }

      await setDoc(doc(db, "admins", emailLower), {
        email: emailLower,
        name: nameInput || emailLower.split("@")[0],
        role: "co_admin",
        addedBy: auth.currentUser.uid,
        createdAt: serverTimestamp()
      });

      document.getElementById("add-admin-form").reset();
      setStatusMessage(
        msgEl,
        createdNewAuthAccount
          ? `Neuer Admin „${emailLower}“ wurde angelegt und freigeschaltet!`
          : `„${emailLower}“ hatte bereits ein Konto und wurde mit dem bestehenden Passwort als Admin freigeschaltet!`,
        "success"
      );

      await loadAdminAccountsList();
    } catch (err) {
      console.error("Admin konnte nicht hinzugefügt werden:", err);
      setStatusMessage(msgEl, "Admin konnte nicht hinzugefügt werden. Bitte erneut versuchen.", "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}
