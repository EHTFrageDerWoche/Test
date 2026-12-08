import { collection, getDocs, updateDoc, doc, query, where, increment } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db, MAX_VOTING_ITEMS } from "./firebase.js";

let isVoteSubmitting = false;

export function getVotingWindowInfo(category) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Berlin",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);

  const map = {};
  parts.forEach((p) => { map[p.type] = p.value; });

  const dayMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const day = dayMap[map.weekday] || 1;
  const hour = Number(map.hour) % 24;
  const isOpen = day === 3 || day === 4 || (day === 5 && hour < 15);

  const berlinDate = new Date(`${map.year}-${map.month}-${map.day}T12:00:00`);
  const diffToMonday = day - 1;
  berlinDate.setDate(berlinDate.getDate() - diffToMonday);
  const weekKey = `eht_vote_${category}_${berlinDate.toISOString().slice(0, 10)}`;

  return { isOpen, weekKey };
}

export function updateVotingButtonLabels() {
  const { isOpen } = getVotingWindowInfo("frage_der_woche");
  const btnFdwLabel = document.getElementById("btn-fdw-label");
  const btnChallengeLabel = document.getElementById("btn-challenge-label");
  const hubSubtitle = document.getElementById("votings-hub-subtitle");
  const homeVotingSub = document.getElementById("home-voting-subtitle");
  const homeLiveBadge = document.getElementById("home-live-badge");

  if (!btnFdwLabel || !homeLiveBadge) return;

  homeLiveBadge.innerHTML = "";

  if (isOpen) {
    btnFdwLabel.textContent = "Top Frage der Woche wählen";
    btnChallengeLabel.textContent = "Top Challenge wählen";
    hubSubtitle.textContent = "Die Abstimmung läuft noch bis Freitag um 15:00 Uhr. Wo gibst du deine Stimme ab?";
    homeVotingSub.textContent = "Jetzt abstimmen (läuft bis Fr 15:00)";
    homeLiveBadge.className = "status-pill live";

    const dot = document.createElement("span");
    dot.className = "pulse-dot";
    const text = document.createElement("span");
    text.textContent = "Voting läuft jetzt (bis Fr 15:00)";
    homeLiveBadge.append(dot, text);
  } else {
    btnFdwLabel.textContent = "Top 5 Ranking ansehen: Frage der Woche";
    btnChallengeLabel.textContent = "Top 5 Ranking ansehen: Challenge-Ideen";
    hubSubtitle.textContent = "Aktuell läuft kein Voting. Check hier die aktuellen Top 5 Rankings ab:";
    homeVotingSub.textContent = "Aktuelle Top 5 Rankings ansehen";
    homeLiveBadge.className = "status-pill ranking";

    const text = document.createElement("span");
    text.textContent = "🏆 Top 5 Rankings & Tippspiel online";
    homeLiveBadge.appendChild(text);
  }
}

async function handleVote(targetId, allItems, weekKey, category) {
  if (isVoteSubmitting) return;
  isVoteSubmitting = true;

  try {
    const previousId = localStorage.getItem(weekKey);

    if (previousId === targetId) {
      const prevItem = allItems.find((i) => i.id === targetId);
      if (prevItem && (Number(prevItem.data.votes) || 0) > 0) {
        await updateDoc(doc(db, "fragen", targetId), { votes: increment(-1) });
      }
      localStorage.removeItem(weekKey);
    } else {
      if (previousId) {
        const prevItem = allItems.find((i) => i.id === previousId);
        if (prevItem && (Number(prevItem.data.votes) || 0) > 0) {
          await updateDoc(doc(db, "fragen", previousId), { votes: increment(-1) });
        }
      }
      await updateDoc(doc(db, "fragen", targetId), { votes: increment(1) });
      localStorage.setItem(weekKey, targetId);
    }

    await loadVotingForCategory(category);
  } catch (err) {
    console.error("Fehler beim Abstimmen:", err);
    alert("Stimme konnte nicht gespeichert werden.");
  } finally {
    isVoteSubmitting = false;
  }
}

export async function loadVotingForCategory(category) {
  const isChallenge = category === "challenge";
  const { isOpen, weekKey } = getVotingWindowInfo(category);

  const titleEl = document.getElementById(isChallenge ? "voting-challenge-title" : "voting-fdw-title");
  const bannerEl = document.getElementById(isChallenge ? "voting-challenge-banner" : "voting-fdw-banner");
  const contentEl = document.getElementById(isChallenge ? "voting-challenge-content" : "voting-fdw-content");

  contentEl.innerHTML = "";
  const loadingHint = document.createElement("p");
  loadingHint.className = "empty-hint";
  loadingHint.textContent = "Lädt...";
  contentEl.appendChild(loadingHint);

  bannerEl.innerHTML = "";
  if (isOpen) {
    titleEl.textContent = isChallenge ? "Top Challenge wählen ⚡" : "Top Frage der Woche wählen ❓";
    bannerEl.className = "voting-banner open";
    const strong1 = document.createElement("strong");
    strong1.textContent = "Abstimmung läuft! 🔥";
    const strong2 = document.createElement("strong");
    strong2.textContent = "Freitag um 15:00 Uhr";
    bannerEl.append(strong1, " Gib bis ", strong2, " deinem Favoriten deine Stimme – danach siehst du hier die Top 5.");
  } else {
    titleEl.textContent = isChallenge ? "Top 5 Challenge-Ideen 🏆" : "Top 5 Frage der Woche 🏆";
    bannerEl.className = "voting-banner closed";
    const strong1 = document.createElement("strong");
    strong1.textContent = "Voting beendet!";
    const strong2 = document.createElement("strong");
    strong2.textContent = "Mittwoch um 00:00 Uhr";
    const midText = isChallenge
      ? " Das sind eure Top 5 Challenges. Die nächste Abstimmung startet am "
      : " Das sind eure Top 5 Fragen. Die nächste Abstimmung startet am ";
    bannerEl.append(strong1, midText, strong2, ".");
  }

  try {
    const q = query(collection(db, "fragen"), where("selected", "==", true));
    const snapshot = await getDocs(q);

    const items = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      if (isChallenge) {
        if (data.category === "challenge") items.push({ id: docSnap.id, data });
      } else if (data.category !== "community" && data.category !== "challenge") {
        items.push({ id: docSnap.id, data });
      }
    });

    const limitedItems = items
      .sort((a, b) => {
        const prioA = a.data.priority ?? 2;
        const prioB = b.data.priority ?? 2;
        if (prioA !== prioB) return prioA - prioB;
        return (a.data.manualOrder ?? 0) - (b.data.manualOrder ?? 0);
      })
      .slice(0, MAX_VOTING_ITEMS);

    contentEl.innerHTML = "";

    if (limitedItems.length === 0) {
      const emptyP = document.createElement("p");
      emptyP.className = "empty-hint";
      emptyP.textContent = isChallenge
        ? "Aktuell stehen noch keine Challenge-Ideen im Voting. Schau bald wieder rein! 👀"
        : "Aktuell stehen noch keine Fragen im Voting. Schau bald wieder rein! 👀";
      contentEl.appendChild(emptyP);
      return;
    }

    if (isOpen) {
      const currentVotedId = localStorage.getItem(weekKey);
      const totalVotes = limitedItems.reduce((sum, item) => sum + (Number(item.data.votes) || 0), 0);

      limitedItems.forEach((item) => {
        const votes = Number(item.data.votes) || 0;
        const percent = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
        const isVotedByMe = currentVotedId === item.id;

        const card = document.createElement("div");
        card.className = `vote-card${isVotedByMe ? " voted" : ""}`;

        const progressBg = document.createElement("div");
        progressBg.className = "vote-progress-bg";
        progressBg.style.width = `${percent}%`;

        const inner = document.createElement("div");
        inner.className = "vote-card-inner";

        const meta = document.createElement("div");
        meta.className = "meta";
        meta.textContent = `Von ${item.data.author}`;

        const body = document.createElement("div");
        body.className = "question-text";
        body.textContent = item.data.text;

        const footer = document.createElement("div");
        footer.className = "vote-card-footer";

        const countPill = document.createElement("span");
        countPill.className = "vote-count-pill";
        const voteWord = votes === 1 ? "1 Stimme" : `${votes} Stimmen`;
        countPill.textContent = totalVotes > 0 ? `${voteWord} • ${percent}%` : voteWord;

        const voteBtn = document.createElement("button");
        voteBtn.type = "button";
        voteBtn.className = `vote-action-btn${isVotedByMe ? " active-vote" : ""}`;
        voteBtn.textContent = isVotedByMe ? "✓ Dein Vote" : "Voten 🔥";
        voteBtn.addEventListener("click", () => handleVote(item.id, limitedItems, weekKey, category));

        footer.append(countPill, voteBtn);
        inner.append(meta, body, footer);
        card.append(progressBg, inner);
        contentEl.appendChild(card);
      });
    } else {
      const top5 = [...limitedItems]
        .sort((a, b) => (Number(b.data.votes) || 0) - (Number(a.data.votes) || 0))
        .slice(0, 5);

      const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };

      top5.forEach((item, idx) => {
        const rank = idx + 1;
        const votes = Number(item.data.votes) || 0;

        const card = document.createElement("div");
        card.className = `rank-card rank-${rank}`;

        const badge = document.createElement("div");
        badge.className = "rank-badge";
        badge.textContent = medals[rank] || `${rank}.`;

        const content = document.createElement("div");
        content.className = "rank-content";

        const meta = document.createElement("div");
        meta.className = "meta";
        meta.textContent = `Platz ${rank} • Von ${item.data.author}`;

        const body = document.createElement("div");
        body.className = "question-text";
        body.textContent = item.data.text;

        const votesTag = document.createElement("span");
        votesTag.className = "rank-votes";
        votesTag.textContent = votes === 1 ? "1 Stimme" : `${votes} Stimmen`;

        content.append(meta, body, votesTag);
        card.append(badge, content);
        contentEl.appendChild(card);
      });
    }
  } catch (err) {
    console.error("Fehler beim Laden der Abstimmung:", err);
    contentEl.innerHTML = "";
    const errP = document.createElement("p");
    errP.className = "status-msg text-error";
    errP.textContent = "Fehler beim Laden der Abstimmung.";
    contentEl.appendChild(errP);
  }
}

export function initVotingModule() {
  updateVotingButtonLabels();
}
