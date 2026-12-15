/** Text for the loading state; `waiting` when the server has no record yet (just restarted). */
export function preparingText(what: string, waiting?: boolean): string {
  return waiting
    ? `The server has just restarted and is preparing ${what}. This usually takes a minute or two; the page will load by itself.`
    : `Putting ${what} together…`;
}
