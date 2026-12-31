import { MobileFooter } from "@/components/layout/mobile-footer.tsx";
import { Loading } from "@/components/loading.tsx";
import { ProtectedRoute } from "@/features/auth/protected-route.tsx";
import { useAuth } from "@/features/auth/use-auth.ts";
import {
  CurrentUserProvider,
  toCurrentUser,
} from "@/features/auth/use-current-user.ts";
import { MealRecordsNavigationProvider } from "@/features/meal-records/record-navigation.tsx";
import {
  ABOUT_PATH,
  ACCOUNT_PATH,
  ADMIN_ACCOUNT_PATH,
  ADMIN_PATH,
  ADMIN_REQUESTS_PATH,
  LOGIN_PATH,
  loginReturnPath,
  MEAL_RECORDS_PATH,
  SEARCH_PATH,
  SETTINGS_PATH,
} from "@/utils/path.ts";
import { AbsoluteCenter, Box } from "@chakra-ui/react";
import React, { Suspense, useEffect, useState } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useMatch,
} from "react-router";

function App() {
  const { currentUser: authUser, isLoading, error: authError } = useAuth();
  const currentUser = toCurrentUser(authUser, authError, isLoading);
  // These public pages can hold unsaved private notes while an administrator is editing.
  const editorOwner = currentUser.type === "admin" ? currentUser.id : undefined;
  const location = useLocation();
  const isAdminPath = !!useMatch(`${ADMIN_PATH}/*`);
  const isLoginPath = !!useMatch(LOGIN_PATH);
  // Rebuilding the map is slow, so the search page stays mounted (hidden)
  // while the user is on a page the footer or a record links to.
  const onSearch = location.pathname === SEARCH_PATH;
  const [searchMounted, setSearchMounted] = useState(onSearch);
  if (onSearch && !searchMounted) {
    setSearchMounted(true);
  }
  const showSearch =
    onSearch || (searchMounted && keepsSearchAlive(location.pathname));

  useEffect(() => {
    const manifestHref = isAdminPath
      ? "/admin-manifest.webmanifest"
      : "/manifest.webmanifest";
    const touchIconHref = isAdminPath ? "/admin-pwa-512.png" : "/pwa-512.png";
    let manifestLink = document.querySelector<HTMLLinkElement>(
      'link[rel="manifest"]',
    );
    let touchIconLink = document.querySelector<HTMLLinkElement>(
      'link[rel="apple-touch-icon"]',
    );

    if (!manifestLink) {
      manifestLink = document.createElement("link");
      manifestLink.rel = "manifest";
      document.head.append(manifestLink);
    }

    manifestLink.href = manifestHref;
    if (!touchIconLink) {
      touchIconLink = document.createElement("link");
      touchIconLink.rel = "apple-touch-icon";
      document.head.append(touchIconLink);
    }

    touchIconLink.href = touchIconHref;
  }, [isAdminPath]);

  return (
    <CurrentUserProvider value={currentUser}>
      <MealRecordsNavigationProvider>
        {/* Before <Routes> so a page's title effect runs after the hidden map's. */}
        {showSearch && (
          <Box boxSize="full" display={onSearch ? undefined : "none"}>
            <Suspense
              fallback={
                <AbsoluteCenter>
                  <Loading size="xl" />
                </AbsoluteCenter>
              }
            >
              <LazySearchPage active={onSearch} />
            </Suspense>
          </Box>
        )}
        <Routes>
          {/* Rendered above, so the map survives a trip to another page. */}
          <Route
            path={SEARCH_PATH}
            element={
              onSearch ? null : (
                <Navigate
                  to={{
                    pathname: SEARCH_PATH,
                    search: location.search,
                    hash: location.hash,
                  }}
                  state={location.state}
                  replace
                />
              )
            }
          />

          <Route
            element={
              <Suspense
                fallback={
                  <AbsoluteCenter>
                    <Loading size="xl" />
                  </AbsoluteCenter>
                }
              >
                <Outlet />
              </Suspense>
            }
          >
            <Route
              path="/venues/:venueId"
              element={<LazyVenuePage key={editorOwner} />}
            />
            <Route
              path={MEAL_RECORDS_PATH}
              element={<LazyMealRecordsPage key={editorOwner} />}
            />
            <Route
              path={`${MEAL_RECORDS_PATH}/:mealRecordId`}
              element={<LazyMealRecordDetailPage />}
            />
            <Route path={ABOUT_PATH} element={<LazyAboutPage />} />
            <Route path={SETTINGS_PATH} element={<LazySettingsPage />} />
            {/* Keeps account/sessions/MCP tokens inside the Admin PWA's /admin/ scope so OS in-app browser chrome stays hidden. */}
            <Route
              path={ADMIN_ACCOUNT_PATH}
              element={
                <ProtectedRoute
                  permissionPredicate={(user) => {
                    return user.type === "admin";
                  }}
                >
                  <LazyAccountPage />
                </ProtectedRoute>
              }
            />
            <Route
              path={ADMIN_REQUESTS_PATH}
              element={
                <ProtectedRoute
                  permissionPredicate={(user) => {
                    return user.type === "admin";
                  }}
                >
                  <LazyAdminRequestsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path={`${ADMIN_PATH}/*`}
              element={
                <ProtectedRoute
                  permissionPredicate={(user) => {
                    return user.type === "admin";
                  }}
                >
                  <LazyAdminPage />
                </ProtectedRoute>
              }
            />
            <Route
              path={ACCOUNT_PATH}
              element={
                <ProtectedRoute>
                  <LazyAccountPage />
                </ProtectedRoute>
              }
            />
            <Route
              path={LOGIN_PATH}
              element={
                currentUser.type === "guest" ? (
                  currentUser.authPending ? (
                    <Box position="relative" height="100vh" width="100vw">
                      <AbsoluteCenter>
                        <Loading size="xl" />
                      </AbsoluteCenter>
                    </Box>
                  ) : (
                    <LazyLoginPage />
                  )
                ) : (
                  <Navigate
                    to={loginReturnPath(
                      new URLSearchParams(location.search).get("redirectTo"),
                    )}
                    replace
                  />
                )
              }
            />
            <Route path="*" element={<Navigate to={SEARCH_PATH} replace />} />
          </Route>
        </Routes>
        {!isAdminPath && !isLoginPath && <MobileFooter />}
      </MealRecordsNavigationProvider>
    </CurrentUserProvider>
  );
}

function keepsSearchAlive(pathname: string) {
  return (
    pathname === MEAL_RECORDS_PATH ||
    pathname.startsWith(`${MEAL_RECORDS_PATH}/`) ||
    pathname === ACCOUNT_PATH ||
    pathname === ABOUT_PATH ||
    pathname === SETTINGS_PATH ||
    pathname.startsWith("/venues/")
  );
}

const LazySearchPage = React.lazy(() => {
  // The map is the largest download on the first screen, so fetch it alongside the page, not after it.
  // The page's own import of the map reports a failed load.
  import("@/features/map/map.tsx").catch(() => {});
  return import("./pages/search");
});
const LazyAdminPage = React.lazy(() => import("./pages/admin"));
const LazyAdminRequestsPage = React.lazy(
  () => import("./pages/admin/requests.tsx"),
);
const LazyLoginPage = React.lazy(() => import("./pages/login"));
const LazyAccountPage = React.lazy(() => import("./pages/account"));
const LazyVenuePage = React.lazy(() => import("./pages/venue"));
const LazyMealRecordsPage = React.lazy(() => import("./pages/meal-records"));
const LazyMealRecordDetailPage = React.lazy(
  () => import("./pages/meal-records/detail.tsx"),
);
const LazyAboutPage = React.lazy(() => import("./pages/about"));
const LazySettingsPage = React.lazy(() => import("./pages/settings"));

export default App;
