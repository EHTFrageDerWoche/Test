import { auth, getAdminRoleInfo } from "./js/firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { initFragenModule } from "./js/fragen.js";
import { initVotingModule, updateVotingButtonLabels, loadVotingForCategory } from "./js/voting.js";
// TIPPSPIEL TEMPORÄR DEAKTIVIERT:
// import { initTippspielModule, refreshTippspielAuthState } from "./js/tippspiel.js";
import { initAdminModule, openAdminDashboard, handleAdminAuthStateChange } from "./js/admin.js";

const VIEW_IDS = [
  "home-view",
  "form-view",
  "votings-hub-view",
  "voting-fdw-view",
  "voting-challenge-view",
  "tippspiel-view",
  "login-view",
  "admin-view",
  "impressum-view",
  "datenschutz-view"
];

export function showOnlyView(viewId) {
  VIEW_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });
  const target = document.getElementById(viewId);
  if (target) target.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function bindNavigation() {
  const bindNav = (id, targetViewId, callback) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", () => {
      showOnlyView(targetViewId);
      if (typeof callback === "function") callback();
    });
  };

  bindNav("go-to-form-btn", "form-view", () => {
    const fs = document.getElementById("form-status");
    if (fs) fs.textContent = "";
  });

  bindNav("go-to-votings-btn", "votings-hub-view", () => {
    updateVotingButtonLabels();
  });

  // TIPPSPIEL TEMPORÄR DEAKTIVIERT:
  // bindNav("go-to-tippspiel-btn", "tippspiel-view", () => {
  //   refreshTippspielAuthState();
  // });

  ["back-from-form", "back-from-votings-hub", "back-from-tippspiel", "back-to-home"].forEach((id) => {
    bindNav(id, "home-view", () => updateVotingButtonLabels());
  });

  bindNav("open-voting-fdw-btn", "voting-fdw-view", () => {
    loadVotingForCategory("frage_der_woche");
  });

  bindNav("open-voting-challenge-btn", "voting-challenge-view", () => {
    loadVotingForCategory("challenge");
  });

  document.querySelectorAll(".back-to-votings-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      showOnlyView("votings-hub-view");
      updateVotingButtonLabels();
    });
  });

  bindNav("open-impressum-btn", "impressum-view");
  bindNav("open-datenschutz-btn", "datenschutz-view");
  bindNav("open-datenschutz-from-form", "datenschutz-view");
  bindNav("open-form-from-impressum", "form-view", () => {
    const fs = document.getElementById("form-status");
    if (fs) fs.textContent = "";
  });

  document.querySelectorAll(".back-from-legal-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      showOnlyView("home-view");
      updateVotingButtonLabels();
    });
  });

  const adminTrigger = document.getElementById("toggle-admin");
  if (adminTrigger) {
    adminTrigger.addEventListener("click", async () => {
      const roleInfo = await getAdminRoleInfo(auth.currentUser);
      if (roleInfo.isAdmin) {
        openAdminDashboard(roleInfo.isSuperAdmin, showOnlyView);
      } else {
        const errEl = document.getElementById("login-error");
        if (errEl) errEl.textContent = "";
        showOnlyView("login-view");
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindNavigation();
  initFragenModule();
  initVotingModule();
  // TIPPSPIEL TEMPORÄR DEAKTIVIERT:
  // initTippspielModule();
  initAdminModule(showOnlyView);

  onAuthStateChanged(auth, async (user) => {
    await handleAdminAuthStateChange(user, showOnlyView);
    // TIPPSPIEL TEMPORÄR DEAKTIVIERT:
    // const tippView = document.getElementById("tippspiel-view");
    // if (tippView && !tippView.classList.contains("hidden")) {
    //   await refreshTippspielAuthState();
    // }
  });

  // TIPPSPIEL TEMPORÄR DEAKTIVIERT:
  // window.addEventListener("focus", async () => {
  //   const tippView = document.getElementById("tippspiel-view");
  //   if (auth.currentUser && tippView && !tippView.classList.contains("hidden")) {
  //     try {
  //       await auth.currentUser.reload();
  //       await refreshTippspielAuthState();
  //     } catch (err) {
  //       console.warn("Status-Aktualisierung beim Fokus-Wechsel übersprungen:", err);
  //     }
  //   }
  // });
});
