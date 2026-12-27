import { Activity, Home, Plus, Wallet } from 'lucide-react';
import type { RouteView } from '../types';

interface MobileBottomNavProps {
  activeRoute: RouteView;
  onNavigate: (route: RouteView) => void;
}

export function MobileBottomNav({ activeRoute, onNavigate }: MobileBottomNavProps) {
  const tabs: { route: RouteView; label: string; icon: typeof Home }[] = [
    { route: 'markets', label: 'Markets', icon: Home },
    { route: 'activity', label: 'Activity', icon: Activity },
    { route: 'create', label: 'Create', icon: Plus },
    { route: 'portfolio', label: 'Portfolio', icon: Wallet },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-[56px] bg-white/95 dark:bg-[#16222E]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-[#2C3E50]"
    >
      <div className="grid grid-cols-4 h-full">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active =
            activeRoute === tab.route || (tab.route === 'markets' && activeRoute === 'market');
          return (
            <button
              key={tab.route}
              type="button"
              onClick={() => onNavigate(tab.route)}
              className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                active
                  ? 'text-[#1652F0] dark:text-[#60A5FA]'
                  : 'text-[#6B7280] dark:text-[#94A3B8]'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
              <span className="text-[10px] font-semibold leading-none">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
