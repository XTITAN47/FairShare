import { Loader2 } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router';
import { AppShell } from './components/AppShell';
import { useAuth } from './lib/auth';
import { isNative } from './lib/platform';
import { AuthLayout } from './pages/auth/AuthLayout';
import { HomePage } from './pages/HomePage';

// Screens past the first one load on demand to keep the initial bundle small.
const GroupPage = lazy(() => import('./pages/GroupPage'));
const GroupsPage = lazy(() => import('./pages/GroupsPage'));
const ExpenseFormPage = lazy(() => import('./pages/ExpenseFormPage'));
const ActivityPage = lazy(() => import('./pages/ActivityPage'));
const AnalysisPage = lazy(() => import('./pages/AnalysisPage'));
const WelcomePage = lazy(() => import('./pages/WelcomePage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage'));

export function FullScreenSpinner() {
    return (
        <div className="flex min-h-[50dvh] items-center justify-center text-muted" aria-label="Loading">
            <Loader2 className="h-6 w-6 animate-spin" />
        </div>
    );
}

const page = (node: ReactNode) => <Suspense fallback={<FullScreenSpinner />}>{node}</Suspense>;

function RequireAuth() {
    const { user, loading } = useAuth();
    const location = useLocation();
    if (loading) return <FullScreenSpinner />;
    // Signed-out web visitors to the front door see the landing page; the desktop app goes straight to sign-in.
    if (!user && location.pathname === '/' && !location.search && !isNative()) return <Navigate to="/welcome" replace />;
    if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
    return <Outlet />;
}

function GuestOnly() {
    const { user, loading } = useAuth();
    const next = new URLSearchParams(useLocation().search).get('next');
    if (loading) return <FullScreenSpinner />;
    if (user) return <Navigate to={next && next.startsWith('/') ? next : '/'} replace />;
    return <Outlet />;
}

export const router = createBrowserRouter([
    {
        element: <RequireAuth />,
        children: [
            {
                element: <AppShell />,
                children: [
                    { index: true, element: <HomePage /> },
                    { path: 'groups', element: page(<GroupsPage />) },
                    { path: 'groups/:groupId', element: page(<GroupPage />) },
                    { path: 'activity', element: page(<ActivityPage />) },
                    { path: 'analysis', element: page(<AnalysisPage />) },
                    { path: 'profile', element: page(<ProfilePage />) },
                    { path: 'join/:token', element: page(<JoinPage />) }
                ]
            },
            { path: 'groups/:groupId/expenses/new', element: page(<ExpenseFormPage />) },
            { path: 'groups/:groupId/expenses/:expenseId/edit', element: page(<ExpenseFormPage />) }
        ]
    },
    {
        element: <GuestOnly />,
        children: [
            { path: 'welcome', element: page(<WelcomePage />) },
            {
                element: <AuthLayout />,
                children: [
                    { path: 'login', element: page(<LoginPage />) },
                    { path: 'register', element: page(<RegisterPage />) },
                    { path: 'forgot-password', element: page(<ForgotPasswordPage />) }
                ]
            }
        ]
    },
    // Reachable signed in or out (links from emails).
    {
        element: <AuthLayout />,
        children: [
            { path: 'reset-password', element: page(<ResetPasswordPage />) },
            { path: 'verify-email', element: page(<VerifyEmailPage />) }
        ]
    },
    { path: '*', element: <Navigate to="/" replace /> }
]);
