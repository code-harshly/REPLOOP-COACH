import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { SelectedClientProvider } from '../../state/SelectedClient';
import { CoachHomeScreen } from './CoachHomeScreen';
import { Button } from '../../components/ui/BasicComponents';
import { coachDb } from '../../db/coachDb';
import type { CoachClientLink, CoachProfile } from '../../types';

// Network stays out of unit tests: links/profiles/followers resolve from the
// mocks, the store does the rest.
jest.mock('../coach/coachService', () => ({
  fetchLinks: jest.fn(() => Promise.resolve([])),
  acceptLink: jest.fn(() => Promise.resolve()),
  revokeLink: jest.fn(() => Promise.resolve()),
  renewLink: jest.fn(() => Promise.resolve()),
  fetchClientProfiles: jest.fn(() => Promise.resolve([])),
  fetchMyFollowers: jest.fn(() => Promise.resolve([])),
  subscribePairChanges: jest.fn(() => () => {}),
  getCoachProfile: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../chat/chatService', () => ({
  fetchUnreadMap: jest.fn(() => Promise.resolve({})),
}));
jest.mock('../../sync/coachSync', () => ({
  coachSync: {
    subscribe: jest.fn(() => () => {}),
    syncNow: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
    triggerSync: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
  },
}));

import {
  fetchLinks,
  fetchClientProfiles,
  fetchMyFollowers,
  getCoachProfile,
  acceptLink,
} from '../coach/coachService';
import { CoachPremiumSheet } from '../coach/CoachPremiumSheet';
import { localDb } from '../../db/localDb';
import type { User } from '../../types';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const PROFILE: CoachProfile = {
  id: 'coach_1',
  name: 'Alex Morgan',
  gym: 'Iron Works',
  specialties: ['Strength', 'Conditioning'],
  bio: 'Ten years coaching.',
  description: '',
  inviteCode: 'ABC123',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function link(clientId: string): CoachClientLink {
  return {
    coachId: 'coach_1',
    clientId,
    status: 'active',
    invitedBy: 'client',
    sharingScope: ['workouts', 'nutrition', 'body'],
    aiDataProcessing: false,
    activatedAt: '2026-09-01T00:00:00.000Z',
    expiresAt: '2999-01-01T00:00:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function mountScreen(props: {
  onOpenClient?: (id: string) => void;
  onOpenProfile?: () => void;
  coachProfile?: CoachProfile | null;
}): ReturnType<typeof create> {
  const full = {
    onOpenClient: () => {},
    onOpenProfile: () => {},
    coachProfile: PROFILE,
    ...props,
  };
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <SelectedClientProvider>
            <CoachHomeScreen
              coachName="Alex Morgan"
              inviteCode="ABC123"
              coachProfile={full.coachProfile}
              onOpenClient={full.onOpenClient}
              onOpenProfile={full.onOpenProfile}
              onOpenSettings={() => {}}
              onLogout={() => {}}
            />
          </SelectedClientProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
}

/**
 * Collect rendered text by walking host children only. A full-tree walk
 * picks up prop junk (component names, context objects — some of which loop)
 * that breaks adjacency matching like "3 Followers".
 */
function textOf(tree: ReturnType<typeof create>): string {
  const out: string[] = [];
  const walk = (node: any) => {
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(tree.toJSON());
  return out.join(' ');
}

async function flush() {
  await act(async () => {});
}

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
  await localDb.wipe();
  jest.clearAllMocks();
  (fetchLinks as jest.Mock).mockResolvedValue([]);
  (fetchClientProfiles as jest.Mock).mockResolvedValue([]);
  (fetchMyFollowers as jest.Mock).mockResolvedValue([]);
  (getCoachProfile as jest.Mock).mockResolvedValue(null);
});

describe('CoachHomeScreen Instagram header', () => {
  it('shows follower and client counts like stats', async () => {
    (fetchLinks as jest.Mock).mockResolvedValue([link('c1'), link('c2')]);
    (fetchMyFollowers as jest.Mock).mockResolvedValue([
      { clientId: 'f1', createdAt: '2026-09-01T00:00:00.000Z' },
      { clientId: 'f2', createdAt: '2026-09-02T00:00:00.000Z' },
      { clientId: 'f3', createdAt: '2026-09-03T00:00:00.000Z' },
    ]);
    const tree = mountScreen({});
    await flush();
    const text = textOf(tree);
    // 3 followers, 2 active clients — counts sit next to their labels.
    expect(text).toMatch(/3 Followers/);
    expect(text).toMatch(/2 Clients/);
    act(() => tree.unmount());
  });

  it('shows bio, gym and specialties from the profile', async () => {
    const tree = mountScreen({});
    await flush();
    const text = textOf(tree);
    expect(text).toContain('Ten years coaching.');
    expect(text).toContain('Iron Works');
    expect(text).toContain('Strength');
    expect(text).toContain('Conditioning');
    act(() => tree.unmount());
  });

  it('Edit Profile opens the profile screen', async () => {
    let opened = 0;
    const tree = mountScreen({ onOpenProfile: () => { opened += 1; } });
    await flush();
    const btn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Edit Profile'));
    expect(btn).toBeTruthy();
    act(() => {
      btn!.props.onPress();
    });
    expect(opened).toBe(1);
    act(() => tree.unmount());
  });

  it('refreshes a stale profile from the cloud', async () => {
    (getCoachProfile as jest.Mock).mockResolvedValue({ ...PROFILE, bio: 'Fresh bio.' });
    const tree = mountScreen({ coachProfile: null });
    await flush();
    expect(textOf(tree)).toContain('Fresh bio.');
    act(() => tree.unmount());
  });

  it('blocks the 4th accept for free coaches and opens the paywall', async () => {
    (fetchLinks as jest.Mock).mockResolvedValue([
      link('c1'), link('c2'), link('c3'),
      { ...link('c4'), status: 'pending' as const },
    ]);
    const tree = mountScreen({});
    await flush();
    const acceptBtn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Accept'));
    expect(acceptBtn).toBeTruthy();
    await act(async () => {
      await acceptBtn!.props.onPress();
    });
    expect(acceptLink).not.toHaveBeenCalled();
    // Accept sheet opens; confirming runs into the seat gate.
    const confirmBtn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Accept ·'));
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      await confirmBtn!.props.onPress();
    });
    expect(acceptLink).not.toHaveBeenCalled();
    expect(tree.root.findByType(CoachPremiumSheet).props.isOpen).toBe(true);
    expect(tree.root.findByType(CoachPremiumSheet).props.need).toBe('standard');
    act(() => tree.unmount());
  });

  it('lets a Standard coach accept the 4th client', async () => {
    const now = new Date().toISOString();
    localDb.setUser({
      id: 'coach_1', email: 'c@example.com', name: 'Alex', dob: '1990-01-01',
      sex: 'male', heightCm: 180, weightKg: 80,
      unitPrefs: { weight: 'kg', height: 'cm', water: 'ml' },
      createdAt: now, updatedAt: now,
      premiumPlan: 'standard_monthly', premiumExpiresAt: '2999-01-01T00:00:00.000Z',
    } as User);
    (fetchLinks as jest.Mock).mockResolvedValue([
      link('c1'), link('c2'), link('c3'),
      { ...link('c4'), status: 'pending' as const },
    ]);
    const tree = mountScreen({});
    await flush();
    const acceptBtn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Accept'));
    await act(async () => {
      await acceptBtn!.props.onPress();
    });
    // Accept opens the sheet; confirming passes months + reply through.
    const confirmBtn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Accept ·'));
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      await confirmBtn!.props.onPress();
    });
    expect(acceptLink).toHaveBeenCalledWith('c4', 3, '');
    expect(tree.root.findByType(CoachPremiumSheet).props.isOpen).toBe(false);
    act(() => tree.unmount());
  });

  it('gates renewals the same way and offers Upgrade at the cap', async () => {
    (fetchLinks as jest.Mock).mockResolvedValue([
      link('c1'), link('c2'), link('c3'),
      { ...link('c9'), status: 'expired' as const, expiresAt: '2000-01-01T00:00:00.000Z' },
    ]);
    const tree = mountScreen({});
    await flush();
    expect(textOf(tree)).toContain('Upgrade');
    const upgrade = tree.root.findByProps({ accessibilityLabel: 'Upgrade membership' });
    act(() => {
      upgrade.props.onPress();
    });
    expect(tree.root.findByType(CoachPremiumSheet).props.isOpen).toBe(true);
    const renewBtn = tree.root
      .findAllByType(Button)
      .find((b) => JSON.stringify(b.props.children).includes('Renew'));
    expect(renewBtn).toBeTruthy();
    await act(async () => {
      await renewBtn!.props.onPress();
    });
    expect(tree.root.findByType(CoachPremiumSheet).props.need).toBe('standard');
    act(() => tree.unmount());
  });

  it('lists clients under Clients and opens the tapped one', async () => {
    (fetchLinks as jest.Mock).mockResolvedValue([link('c1')]);
    (fetchClientProfiles as jest.Mock).mockResolvedValue([
      { id: 'c1', name: 'Sam Lee', dob: '1995-01-01', sex: 'male', heightCm: 180, weightKg: 80 },
    ]);
    let opened: string | null = null;
    const tree = mountScreen({ onOpenClient: (id) => { opened = id; } });
    await flush();
    const text = textOf(tree);
    expect(text).toContain('Clients');
    expect(text).toContain('Sam Lee');
    const childText = (node: any, seen = new Set<unknown>()): string => {
      if (typeof node === 'string') return node;
      if (!node || typeof node !== 'object' || seen.has(node)) return '';
      seen.add(node);
      if (Array.isArray(node)) return node.map((c) => childText(c, seen)).join(' ');
      return childText(node.children ?? node.props?.children, seen);
    };
    const row = tree.root.findAll(
      (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Sam Lee')
    )[0];
    expect(row).toBeTruthy();
    act(() => {
      row.props.onPress();
    });
    expect(opened).toBe('c1');
    act(() => tree.unmount());
  });
});
