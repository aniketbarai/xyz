/**
 * Single outbound HTTP entry point.
 * All calls to Google go through this object so they can be substituted in tests
 * without touching production code or opening real network connections.
 */
export const httpClient = {
  request(url, options) {
    return fetch(url, options);
  },
};
