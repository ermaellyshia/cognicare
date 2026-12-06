/**
 * CogniCare - intro-steps.js
 * Splits a game's intro screen into two short steps so it is easier to read:
 *   Step 1: "About this game"   -> Next button
 *   Step 2: instructions/example -> Start Game button
 *
 * Used by find.html, tap.html and pairs.html.
 * Elements inside #intro are tagged  data-step="1"  or  data-step="2".
 * The page needs these IDs:  intro, next-btn, start-btn
 * The game's own script (game-find.js etc.) is not changed.
 */
const intro = document.getElementById("intro");
const nextBtn = document.getElementById("next-btn");
const startBtn = document.getElementById("start-btn");

if (intro && nextBtn && startBtn) {
  const stepOne = intro.querySelectorAll('[data-step="1"]');
  const stepTwo = intro.querySelectorAll('[data-step="2"]');

  function showStep(step, moveFocus = false) {
    stepOne.forEach((el) => { el.hidden = step !== 1; });
    stepTwo.forEach((el) => { el.hidden = step !== 2; });
    nextBtn.hidden = step !== 1;
    startBtn.hidden = step !== 2;
    if (moveFocus) {
      window.scrollTo({ top: 0 });
      (step === 1 ? nextBtn : startBtn).focus({ preventScroll: true });
    }
  }

  nextBtn.addEventListener("click", () => showStep(2, true));

  // Whenever the intro is shown again (new round or "play again"), start at step 1
  new MutationObserver(() => {
    if (!intro.hidden) showStep(1);
  }).observe(intro, { attributes: true, attributeFilter: ["hidden"] });

  showStep(1);
}