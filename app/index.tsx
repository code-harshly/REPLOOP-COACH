import { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, AppState, BackHandler } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../src/theme/tokens';
import { CoachHomeScreen } from '../src/features/home/CoachHomeScreen';
import { ClientDetailScreen } from '../src/features/home/ClientDetailScreen';
import { CoachProfileScreen } from '../src/features/profile/CoachProfileScreen';
import { CoachSettingsScreen } from '../src/features/settings/CoachSettingsScreen';
import { CoachWorkoutScreen } from '../src/features/workout/CoachWorkoutScreen';
import { CoachDietScreen } from '../src/features/diet/CoachDietScreen';
import { ChatListScreen } from '../src/features/chat/ChatListScreen';
import { ChatThreadScreen } from '../src/features/chat/ChatThreadScreen';
import { CoachAiChatScreen } from '../src/features/ai/CoachAiChatScreen';
import { RecipeBuilderScreen } from '../src/features/diet/RecipeBuilderScreen';
import { fetchUnreadMap, subscribeMyMessages } from '../src/features/chat/chatService';
import { AuthModal } from '../src/features/auth/AuthModal';
import { CoachOnboarding } from '../src/features/coach/CoachOnboarding';
import { getCoachProfile } from '../src/features/coach/coachService';
import { getStoredSession, signOut } from '../src/features/auth/authService';
import { localDb } from '../src/db/localDb';
import { coachDb } from '../src/db/coachDb';
import { syncEngine } from '../src/sync/syncEngine';
import { coachSync } from '../src/sync/coachSync';
import { SelectedClientProvider, useSelectedClient } from '../src/state/SelectedClient';
import { FloatingNav, type TabId as CoachTab } from '../src/components/nav/FloatingNav';
import { Dialog } from '../src/components/ui/Modals';
import { resolveCoachBackTarget } from '../src/lib/backNav';
import type { User, CoachProfile } from '../src/types';

// Coach tab ids come from the shared FloatingNav (Clients / Workout / Diet / Chat).

export default function CoachApp() {
  const { tokens } = useTheme();
  const [user, setUser] = useState<User | null>(localDb.getUser());
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isBooting, setIsBooting] = useState(true);
  const [coachProfile, setCoachProfile] = useState<CoachProfile | null>(null);
  const [profileChecked, setProfileChecked] = useState(false);

  useEffect(() => {
    const unsub = localDb.subscribe(() => {
      setUser(localDb.getUser());
    });
    return () => { unsub(); };
  }, []);

  // Coach cache + roster sync follow the signed-in coach (not the tab).
  // Explicit triggers only (boot, foreground, user edits call
  // coachSync.triggerSync at the call site) — never on coachDb.notify,
  // or pull-applies would re-trigger themselves in a loop.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void coachDb.init(user.id).then(() => {
      if (cancelled) return;
      // Cache-first: paint from the stored profile immediately so open never
      // flashes the loading screen; the profile effect below refreshes it.
      const cached = coachDb.getCoachProfile();
      if (cached) setCoachProfile(cached);
      void coachSync.triggerSync('app_boot');
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !cancelled) void coachSync.triggerSync('foreground');
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [user]);

  // Boot: restore persisted session (works offline) or force login.
  useEffect(() => {
    (async () => {
      try {
        await localDb.init();
        const session = await getStoredSession();
        const localUser = localDb.getUser();
        if (session && localUser && localUser.id === session.supabaseUserId) {
          setUser(localUser);
          setIsAuthOpen(false);
          syncEngine.triggerSync('app_boot');
        } else if (session && !localUser) {
          // Session survived but the namespaced store has no user row — the
          // classic "signed in, then bounced to login" symptom. Log the ids
          // so a store write that silently failed is diagnosable.
          console.warn(
            '[coach-boot] session present but no local profile; forcing login',
            { sessionUserId: session.supabaseUserId }
          );
          setIsAuthOpen(true);
        } else {
          setIsAuthOpen(true);
        }
      } catch {
        setIsAuthOpen(true);
      } finally {
        setIsBooting(false);
      }
    })();
  }, []);

  // After auth, refresh the coach profile in the background (online). A null
  // fetch is ambiguous (offline vs genuinely no profile), so it only routes
  // to onboarding when there is no cached profile either — cached coaches go
  // straight to the shell and correct silently when the fetch lands.
  useEffect(() => {
    if (!user || profileChecked) return;
    let cancelled = false;
    (async () => {
      try {
        const profile = await getCoachProfile();
        if (!cancelled && profile) {
          coachDb.setCoachProfile(profile);
          setCoachProfile(profile);
        }
      } catch {
        // offline or table missing — onboarding will retry the check
      } finally {
        if (!cancelled) setProfileChecked(true);
      }
    })();
    return () => { cancelled = true; };
  }, [user, profileChecked]);

  const handleLogout = async () => {
    try {
      await syncEngine.triggerSync('pre_logout');
    } catch { /* ignore */ }
    await signOut();
    await localDb.wipe();
    await coachDb.wipe();
    setUser(null);
    setCoachProfile(null);
    setProfileChecked(false);
    setIsAuthOpen(true);
  };

  const handleAccountDeleted = async () => {
    const coachId = user?.id;
    await signOut();
    await localDb.wipe();
    await coachDb.wipe();
    if (coachId) {
      const { clearChatDataForCoach } = await import('../src/features/chat/chatService');
      await clearChatDataForCoach(coachId);
    }
    setUser(null);
    setCoachProfile(null);
    setProfileChecked(false);
    setIsAuthOpen(true);
  };

  if (isBooting) return null;

  // Gate the app behind auth (offline OK if session was persisted)
  if (!user) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: '#000000' }]} edges={['top', 'left', 'right']}>
        <View style={styles.bootWrap}>
          <ExpoImage
            source={require('../assets/splash.png')}
            style={{ width: 96, height: 96, borderRadius: 22, marginBottom: 16 }}
            contentFit="contain"
            accessibilityLabel="REPLOOP Coach logo"
          />
          <Text style={[styles.bootTitle, { color: '#FFFFFF' }]}>REPLOOP Coach</Text>
          <Text style={[styles.bootText, { color: '#A0A0A0' }]}>
            Sign in (internet required once) to coach your clients. Afterwards the roster works fully offline.
          </Text>
        </View>
        <AuthModal isOpen={isAuthOpen || !user} onClose={() => {}} onSuccess={(u) => { setUser(u); setIsAuthOpen(false); }} />
      </SafeAreaView>
    );
  }

  // Signed in but no coach profile yet → onboarding.
  if (profileChecked && !coachProfile) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: tokens.bg }]} edges={['top', 'left', 'right']}>
        <View style={styles.container}>
          <CoachOnboarding onDone={(p) => { coachDb.setCoachProfile(p); setCoachProfile(p); }} />
        </View>
        <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} onSuccess={(u) => { setUser(u); setIsAuthOpen(false); }} />
      </SafeAreaView>
    );
  }

  // Signed in, profile resolving (first online fetch) → brief loading state.
  if (!profileChecked && !coachProfile) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: tokens.bg }]} edges={['top', 'left', 'right']}>
        <View style={[styles.container, styles.centered]}>
          <ActivityIndicator size="large" color={tokens.textSecondary} />
          <Text style={[styles.bootText, { color: tokens.textSecondary, marginTop: 12 }]}>
            Loading your coaching profile…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: tokens.bg }]} edges={['top', 'left', 'right']}>
      <SelectedClientProvider>
        <CoachShell
          coachProfile={coachProfile}
          onLogout={handleLogout}
          onAccountDeleted={handleAccountDeleted}
          onProfileChanged={(p) => { coachDb.setCoachProfile(p); setCoachProfile(p); }}
        />
      </SelectedClientProvider>

      <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} onSuccess={(u) => { setUser(u); setIsAuthOpen(false); }} />
    </SafeAreaView>
  );
}

/**
 * Tab shell (inside SelectedClientProvider so tabs + overlays share the
 * selected client). Mount-only-active: only the current tab is mounted.
 */
const CoachShell: React.FC<{
  coachProfile: CoachProfile | null;
  onLogout: () => void;
  onAccountDeleted: () => Promise<void>;
  onProfileChanged: (profile: CoachProfile) => void;
}> = ({ coachProfile, onLogout, onAccountDeleted, onProfileChanged }) => {
  const { tokens } = useTheme();
  const { setSelectedClientId } = useSelectedClient();
  const [currentTab, setCurrentTab] = useState<CoachTab>('home');
  const [detailClientId, setDetailClientId] = useState<string | null>(null);
  const [threadClientId, setThreadClientId] = useState<string | null>(null);
  const [aiClientId, setAiClientId] = useState<string | null>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isMealBuilderOpen, setIsMealBuilderOpen] = useState(false);
  const [isWorkoutTemplateBuilderOpen, setIsWorkoutTemplateBuilderOpen] = useState(false);
  const [totalUnread, setTotalUnread] = useState(0);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  const refreshUnread = () => {
    void fetchUnreadMap().then((map) => {
      setTotalUnread(Object.values(map).reduce((sum, n) => sum + n, 0));
    });
  };

  useEffect(() => {
    refreshUnread();
  }, [currentTab, detailClientId, threadClientId]);

  // Green chat dot lights live on any inbound message (even while the user
  // sits on another tab), and recomputes on foreground. Opening the thread
  // marks it read, which the dep list above already picks up.
  useEffect(() => {
    const unsub = subscribeMyMessages(() => refreshUnread());
    const appStateSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refreshUnread();
    });
    return () => {
      unsub();
      appStateSub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectTab = (tab: CoachTab) => {
    setDetailClientId(null);
    setThreadClientId(null);
    setIsProfileOpen(false);
    setIsSettingsOpen(false);
    setIsMealBuilderOpen(false);
    setIsWorkoutTemplateBuilderOpen(false);
    setCurrentTab(tab);
  };

  const handleOpenChat = (clientId: string) => {
    setSelectedClientId(clientId);
    setDetailClientId(null);
    setThreadClientId(clientId);
  };

  // Android system back: overlays are plain Views (no nav stack), so without
  // this the OS exits the app from anywhere. Routing lives in lib/backNav;
  // other tabs keep the direct OS exit. No-op on iOS.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      switch (resolveCoachBackTarget({
        showExitConfirm,
        aiClientId,
        threadClientId,
        detailClientId,
        isMealBuilderOpen,
        isSettingsOpen,
        isProfileOpen,
        currentTab,
      })) {
        case 'dismissExit': setShowExitConfirm(false); return true;
        case 'aiChat': setAiClientId(null); return true;
        case 'thread':
          setThreadClientId(null);
          refreshUnread();
          return true;
        case 'detail': setDetailClientId(null); return true;
        case 'mealBuilder': setIsMealBuilderOpen(false); return true;
        case 'settings': setIsSettingsOpen(false); return true;
        case 'profile': setIsProfileOpen(false); return true;
        case 'confirmExit': setShowExitConfirm(true); return true;
        case 'exit': return false;
      }
    });
    return () => sub.remove();
    // refreshUnread is a stable-enough shell helper; re-subscribing on every
    // render would churn the native listener for no benefit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showExitConfirm, aiClientId, threadClientId, detailClientId, isMealBuilderOpen, isSettingsOpen, isProfileOpen, currentTab]);

  return (
    <View style={styles.container}>
      {currentTab === 'home' && (
        <CoachHomeScreen
          coachName={coachProfile?.name ?? 'Coach'}
          inviteCode={coachProfile?.inviteCode ?? ''}
          coachProfile={coachProfile}
          onOpenClient={(id) => setDetailClientId(id)}
          onOpenProfile={() => setIsProfileOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onLogout={onLogout}
        />
      )}
      {currentTab === 'workout' && (
        <CoachWorkoutScreen onTemplateBuilderVisibilityChange={setIsWorkoutTemplateBuilderOpen} />
      )}
      {currentTab === 'diet' && <CoachDietScreen onNewMeal={() => setIsMealBuilderOpen(true)} />}
      {currentTab === 'chat' && (
        <ChatListScreen onOpenThread={(id) => setThreadClientId(id)} />
      )}

      {/* FloatingNav lives inside the SAME container as all screens so
          its position:absolute anchors to the full container height.
          Hidden while an overlay (detail / thread) is open. */}
      <FloatingNav
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        badges={{ chat: totalUnread }}
        visible={
          !detailClientId &&
          !aiClientId &&
          !threadClientId &&
          !isProfileOpen &&
          !isSettingsOpen &&
          !isMealBuilderOpen &&
          !isWorkoutTemplateBuilderOpen
        }
      />

      {/* Full-screen overlay: Coach Profile */}
      {isProfileOpen && coachProfile && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg }]}>
          <CoachProfileScreen
            coachProfile={coachProfile}
            onBack={() => setIsProfileOpen(false)}
            onChanged={(p) => onProfileChanged(p)}
          />
        </View>
      )}

      {/* Full-screen overlay: Coach Settings */}
      {isSettingsOpen && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg }]}>
          <CoachSettingsScreen
            onBack={() => setIsSettingsOpen(false)}
            onAccountDeleted={onAccountDeleted}
            onLogout={() => {
              setIsSettingsOpen(false);
              onLogout();
            }}
            onOpenProfile={() => {
              setIsSettingsOpen(false);
              setIsProfileOpen(true);
            }}
          />
        </View>
      )}

      {/* Full-screen overlay: Client Detail */}
      {detailClientId && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg }]}>
          <ClientDetailScreen
            clientId={detailClientId}
            onBack={() => setDetailClientId(null)}
            onOpenChat={handleOpenChat}
            onOpenAi={(id) => {
              setSelectedClientId(id);
              setAiClientId(id);
            }}
          />
        </View>
      )}

      {/* Full-screen overlay: Meal Builder */}
      {isMealBuilderOpen && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg }]}>
          <RecipeBuilderScreen
            onBack={() => setIsMealBuilderOpen(false)}
            onSaved={() => setIsMealBuilderOpen(false)}
          />
        </View>
      )}

      {/* Full-screen overlay: Chat Thread (above detail) */}
      {threadClientId && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg, zIndex: 20 }]}>
          <ChatThreadScreen
            clientId={threadClientId}
            onBack={() => {
              setThreadClientId(null);
              refreshUnread();
            }}
          />
        </View>
      )}

      {aiClientId && (
        <View style={[styles.overlay, { backgroundColor: tokens.bg, zIndex: 30 }]}>
          <CoachAiChatScreen
            clientId={aiClientId}
            clientName={coachDb.getClientProfile(aiClientId)?.name?.trim() || 'Client'}
            onBack={() => setAiClientId(null)}
          />
        </View>
      )}

      <Dialog
        isOpen={showExitConfirm}
        onClose={() => setShowExitConfirm(false)}
        title="Exit app?"
        description="Are you sure you want to exit or not?"
        confirmText="Exit"
        confirmVariant="destructive"
        onConfirm={() => BackHandler.exitApp()}
        cancelText="Stay"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
  bootWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  bootTitle: {
    fontSize: 22,
    fontWeight: '800',
  },
  bootText: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
