export const SEARCH_PATH = "/search";
export const ADMIN_PATH = "/admin";
export const ADMIN_ACCOUNT_PATH = "/admin/account";
export const ADMIN_REQUESTS_PATH = "/admin/requests";
export const LOGIN_PATH = "/login";
export const ACCOUNT_PATH = "/account";
export const MEAL_RECORDS_PATH = "/meal-records";
export const ABOUT_PATH = "/about";
export const SETTINGS_PATH = "/settings";
export const PRIVACY_POLICY_ID = "privacy-policy";
export const PRIVACY_POLICY_PATH = `${ABOUT_PATH}#${PRIVACY_POLICY_ID}`;

export function loginPathFor(target: string) {
  return `${LOGIN_PATH}?redirectTo=${encodeURIComponent(target)}`;
}

function routeName(pathname: string) {
  return decodeURIComponent(pathname).replace(/\/+$/, "").toLowerCase();
}

export function accountPathFor(pathname: string) {
  try {
    return routeName(pathname) === ADMIN_ACCOUNT_PATH
      ? ADMIN_ACCOUNT_PATH
      : ACCOUNT_PATH;
  } catch {
    return ACCOUNT_PATH;
  }
}

// A 401 after the account page loaded needs a fresh /auth/me, even if SWR has a user.
export function redirectToLogin() {
  const { pathname, search, hash } = window.location;
  const target = accountPathFor(pathname) + search + hash;
  window.location.replace(loginPathFor(target));
}

export function loginReturnPath(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//")) {
    return SEARCH_PATH;
  }
  let url: URL;
  try {
    url = new URL(value, location.origin);
    // React Router also matches percent-encoded, case-insensitive paths with trailing slashes.
    if (routeName(url.pathname) === LOGIN_PATH) {
      return SEARCH_PATH;
    }
  } catch {
    return SEARCH_PATH;
  }
  if (url.origin !== location.origin || url.pathname.startsWith("//")) {
    return SEARCH_PATH;
  }
  return url.pathname + url.search + url.hash;
}

/** Search-page query param that holds the selected shop's id. */
export const SHOP_PARAM = "shop";

/**
 * The single source for a shop's shareable URL: the search page with the shop
 * open. The edge Worker (`edge/og-worker.js`) gives it the shop's OGP tags.
 */
export function shopShareUrl(id: string) {
  return `${location.origin}${SEARCH_PATH}?${SHOP_PARAM}=${encodeURIComponent(id)}`;
}

export function mealRecordPath(id: string) {
  return `${MEAL_RECORDS_PATH}/${encodeURIComponent(id)}`;
}

export function mealRecordShareUrl(id: string) {
  return `${location.origin}${mealRecordPath(id)}`;
}
