import { collection, addDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db, containsOffensiveLanguage, setStatusMessage } from "./firebase.js";

export function initFragenModule() {
  const anonCheckbox = document.getElementById("anon-checkbox");
  const anonStatusHint = document.getElementById("anon-status-hint");
  const nameWrapper = document.getElementById("name-wrapper");
  const senderNameInput = document.getElementById("sender-name");
  const questionTextarea = document.getElementById("question-text");
  const charCounter = document.getElementById("char-counter");
  const questionForm = document.getElementById("question-form");

  if (!questionForm) return;

  function updateFormLabels() {
    const checkedRadio = document.querySelector('input[name="question-category"]:checked');
    const selectedCat = checkedRadio ? checkedRadio.value : "frage_der_woche";
    const heading = document.getElementById("form-heading");
    const label = document.getElementById("question-label");
    const submitBtn = document.getElementById("submit-btn");

    if (selectedCat === "challenge") {
      heading.textContent = "Schlag eine Challenge vor ⚡";
      label.textContent = "Deine Challenge-Idee";
      questionTextarea.placeholder = "Welche Challenge sollen die Jungs im Training oder nach dem Spiel durchziehen?";
      submitBtn.textContent = "Challenge raushauen ⚡";
    } else if (selectedCat === "community") {
      heading.textContent = "Frage an die Mannschaft 🗣️";
      label.textContent = "Deine Community-Frage";
      questionTextarea.placeholder = "Was wolltest du dem Team schon immer mal sagen oder fragen?";
      submitBtn.textContent = "Frage absenden 🚀";
    } else {
      heading.textContent = "Drop deine Frage ❓";
      label.textContent = "Deine Frage der Woche";
      questionTextarea.placeholder = "Wer hat die krasseste Wurfkraft oder die wildeste Kabinen-Story?";
      submitBtn.textContent = "Frage absenden 🚀";
    }
  }

  questionTextarea.addEventListener("input", () => {
    charCounter.textContent = `${questionTextarea.value.length} / 300`;
  });

  document.querySelectorAll('input[name="question-category"]').forEach((radio) => {
    radio.addEventListener("change", updateFormLabels);
  });

  anonCheckbox.addEventListener("change", () => {
    nameWrapper.classList.toggle("hidden", anonCheckbox.checked);
    if (anonCheckbox.checked) {
      senderNameInput.value = "";
      anonStatusHint.textContent = "Dein Name bleibt geheim";
    } else {
      anonStatusHint.textContent = "Dein Name wird angezeigt";
      senderNameInput.focus();
    }
  });

  questionForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = questionTextarea.value.trim();
    const category = document.querySelector('input[name="question-category"]:checked').value;
    const isAnon = anonCheckbox.checked;
    const author = isAnon || !senderNameInput.value.trim() ? "Anonym" : senderNameInput.value.trim();
    const isFlagged = containsOffensiveLanguage(text) || containsOffensiveLanguage(author);
    const status = document.getElementById("form-status");
    const submitBtn = document.getElementById("submit-btn");

    submitBtn.disabled = true;

    try {
      await addDoc(collection(db, "fragen"), {
        text,
        author,
        category,
        flagged: isFlagged,
        selected: false,
        votes: 0,
        priority: 2,
        manualOrder: 0,
        createdAt: serverTimestamp()
      });

      e.target.reset();
      charCounter.textContent = "0 / 300";
      updateFormLabels();
      anonCheckbox.checked = true;
      anonStatusHint.textContent = "Dein Name bleibt geheim";
      nameWrapper.classList.add("hidden");

      const successText = category === "challenge"
        ? "Mega! Deine Challenge-Idee ist beim Team gelandet ⚡"
        : "Stark! Deine Frage wurde erfolgreich abgeschickt 🙌";
      setStatusMessage(status, successText, "success");
    } catch (err) {
      console.error("Fehler beim Absenden der Frage:", err);
      setStatusMessage(status, "Ups, hat nicht geklappt. Versuch's gleich nochmal!", "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}
