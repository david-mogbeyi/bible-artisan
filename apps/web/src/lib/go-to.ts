/** Leaves the app for another site's page. A module of its own so that tests can stand in for it. */
export function goTo(url: string): void {
  window.location.assign(url);
}
