import { useRef, useState } from 'react';
import { AppView, Navbar } from './components/Navbar';
import { HomeView } from './components/HomeView';
import { StudioView } from './components/StudioView';

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('home');
  const [studioLaunchConfig, setStudioLaunchConfig] = useState<{
    initialFile?: File | null;
    triggerUpload?: boolean;
    key: number;
  }>({ key: 0 });

  const externalUploadRef = useRef<(() => void) | null>(null);

  const handleNavigate = (view: AppView, sectionId?: string) => {
    setActiveView(view);
    if (view === 'home' && sectionId) {
      setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenStudio = (options?: { initialFile?: File; triggerUpload?: boolean }) => {
    setStudioLaunchConfig((prev) => ({
      initialFile: options?.initialFile ?? null,
      triggerUpload: options?.triggerUpload ?? false,
      key: prev.key + 1,
    }));
    setActiveView('studio');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleQuickUpload = () => {
    if (activeView === 'studio' && externalUploadRef.current) {
      externalUploadRef.current();
    } else {
      handleOpenStudio({ triggerUpload: true });
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA]">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        onQuickUpload={handleQuickUpload}
      />

      <main>
        {activeView === 'home' ? (
          <HomeView onOpenStudio={handleOpenStudio} />
        ) : (
          <StudioView
            key={studioLaunchConfig.key}
            initialFile={studioLaunchConfig.initialFile}
            onConsumeInitialFile={() =>
              setStudioLaunchConfig((prev) => ({ ...prev, initialFile: null }))
            }
            autoTriggerUpload={studioLaunchConfig.triggerUpload}
            onConsumeAutoUpload={() =>
              setStudioLaunchConfig((prev) => ({ ...prev, triggerUpload: false }))
            }
            externalUploadRef={externalUploadRef}
          />
        )}
      </main>
    </div>
  );
}
