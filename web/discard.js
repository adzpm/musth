// Asking before changes are thrown away. `ask(message)` shows the question
// and resolves to true when the user chooses to discard; it is only called
// when there are changes.
export async function confirmDiscard({ dirty, ask, what, loading }) {
  if (!dirty) return true;
  return Boolean(await ask({
    title: 'Discard your changes?',
    text: `${loading} replaces “${what}”. The changes since it was last loaded, opened or saved will be lost (undo can still bring them back in this session).`,
    discard: 'Discard changes',
  }));
}
