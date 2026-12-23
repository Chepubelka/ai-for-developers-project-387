import AdminPage from "./pages/AdminPage";
import BookingPage from "./pages/BookingPage";
import HomePage from "./pages/HomePage";

function App() {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";

  if (pathname === "/booking") {
    return <BookingPage />;
  }
  if (pathname === "/admin") {
    return <AdminPage />;
  }
  return <HomePage />;
}

export default App;
