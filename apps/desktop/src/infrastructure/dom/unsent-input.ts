/** Whether reloading now would lose something typed or spoken but not sent yet. */
export const hasUnsentInput = (): boolean =>
  document.querySelector('[data-voice]:not([data-voice="idle"])') !== null ||
  [...document.querySelectorAll('textarea')].some((field) => field.value.trim() !== '');
