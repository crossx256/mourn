/** A stand-in avatar drawn on this device, so no name is sent anywhere for it. */
export function initialAvatar(name: string | null | undefined): string {
  const letter = (name?.trim()[0] ?? '?').toUpperCase().replace(/[<>&"']/g, '?');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
    '<rect width="64" height="64" fill="white" fill-opacity="0.13"/>' +
    '<text x="32" y="43" text-anchor="middle" font-family="monospace" font-size="30" fill="white">' +
    `${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
