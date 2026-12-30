import {
    Navigate,
    Outlet,
    useLocation
} from "react-router-dom";

import { useAuth } from "./useAuth";
import { AuthLoading } from "./AuthLoading";

export function ProtectedRoute() {
    const { state } = useAuth();
    const location = useLocation();

    if (state.status === "initializing") {
        return <AuthLoading />;
    }

    if (state.status !== "authenticated") {
        return (
            <Navigate
                to="/login"
                replace
                state={{
                    from: {
                        pathname: location.pathname,
                        search: location.search,
                        hash: location.hash
                    }
                }}
            />
        );
    }

    return <Outlet />;
}
