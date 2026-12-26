import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { WalletProvider } from "./components/Wallet";
import { HomePage } from "./pages/HomePage";
import { MarketPage } from "./pages/MarketPage";
import { PoolsPage } from "./pages/PoolsPage";
import { CreateMarketPage } from "./pages/CreateMarketPage";

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <WalletProvider>
      <div className="app">
        <ScrollToTop />
        <Header />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/market/:id" element={<MarketPage />} />
          <Route path="/pools" element={<PoolsPage />} />
          <Route path="/pools/:id" element={<PoolsPage />} />
          <Route path="/create" element={<CreateMarketPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
        <Footer />
      </div>
    </WalletProvider>
  );
}
