import { useEffect, useState } from 'preact/hooks';
import { TABS, DEFAULT_TAB, isTabId, type TabId } from './tabs';
import { unlockAudioOnFirstGesture } from './audio/context';
import { TabScopeProvider } from './tabs/lifecycle';

function tabFromHash(): TabId {
  const id = location.hash.replace(/^#/, '');
  return isTabId(id) ? id : DEFAULT_TAB;
}

export function App() {
  const [active, setActive] = useState<TabId>(tabFromHash);

  useEffect(() => {
    unlockAudioOnFirstGesture();
    const onHash = () => setActive(tabFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  const select = (id: TabId) => {
    history.replaceState(null, '', `#${id}`);
    setActive(id);
  };

  const current = TABS.find((t) => t.id === active)!;
  const Panel = current.component;

  return (
    <div class="app">
      <div class="panel" id={`panel-${current.id}`} role="tabpanel" aria-labelledby={`tab-${current.id}`}>
        {/* Only the selected tab is mounted; switching unmounts the old one and ends its scope (#9). */}
        <TabScopeProvider key={current.id} id={current.id}>
          <Panel />
        </TabScopeProvider>
      </div>
      <nav class="tabbar" role="tablist" aria-label="Tools">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            type="button"
            class="tab"
            aria-selected={id === active}
            aria-controls={`panel-${id}`}
            onClick={() => select(id)}
          >
            <Icon />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
