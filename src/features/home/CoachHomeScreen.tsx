import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl, type ViewInstance } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { ChevronRight, UserPlus, Phone, Target } from 'lucide-react-native';
import * as Linking from 'expo-linking';
import { useTheme } from '../../theme/tokens';
import {
  Screen,
  Card,
  Button,
  Input,
  NumberInput,
  SectionHeader,
} from '../../components/ui/BasicComponents';
import { AnchoredMenu, Dialog, BottomSheet } from '../../components/ui/Modals';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { coachDb } from '../../db/coachDb';
import { localDb } from '../../db/localDb';
import { coachSync } from '../../sync/coachSync';
import { CoachPremiumSheet } from '../coach/CoachPremiumSheet';
import { activeCoachPlanId, canCoachTakeClient, maxClientsForPlan, COACH_STANDARD_CLIENT_LIMIT, type CoachTier } from '../../lib/premium';
import { fetchLinks, acceptLink, revokeLink, renewLink, fetchClientProfiles, fetchMyFollowers, subscribePairChanges, getCoachProfile } from '../coach/coachService';
import { fetchUnreadMap } from '../chat/chatService';
import { useSelectedClient } from '../../state/SelectedClient';
import type { CoachProfile, WorkoutSession } from '../../types';
import { isLinkLive, programDaysLeft } from '../../types';

const DAY_MS = 24 * 3600 * 1000;

function relDay(iso?: string | null): string {
  if (!iso) return 'never';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}

const initialsOf = (name?: string) => {
  const first = name?.trim().split(' ')[0] || '';
  if (!first) return 'AT';
  return first.slice(0, 2).toUpperCase();
};

interface CoachHomeScreenProps {
  coachName: string;
  inviteCode: string;
  coachProfile?: CoachProfile | null;
  onOpenClient: (clientId: string) => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

export const CoachHomeScreen: React.FC<CoachHomeScreenProps> = ({
  coachName,
  inviteCode,
  coachProfile: coachProfileProp = null,
  onOpenClient,
  onOpenProfile,
  onOpenSettings,
  onLogout,
}) => {
  const { tokens } = useTheme();
  const { setSelectedClientId } = useSelectedClient();
  const avatarButtonRef = useRef<ViewInstance>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [, setTick] = useState(0);
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const [followers, setFollowers] = useState<{ clientId: string; createdAt: string }[]>([]);
  const [profile, setProfile] = useState<CoachProfile | null>(coachProfileProp);
  const [showPremium, setShowPremium] = useState(false);
  const [paywallNeed, setPaywallNeed] = useState<Exclude<CoachTier, 'free'>>('standard');
  // Accept sheet: coach-chosen duration + optional welcome reply.
  const [acceptTarget, setAcceptTarget] = useState<string | null>(null);
  const [acceptMonths, setAcceptMonths] = useState(3);
  const [acceptReply, setAcceptReply] = useState('');

  useEffect(() => {
    const unsubDb = coachDb.subscribe(() => setTick((t) => t + 1));
    // Membership changes live in localDb — re-render so the slots banner and
    // gates pick up a fresh purchase without waiting for a sync tick.
    const unsubUser = localDb.subscribe(() => setTick((t) => t + 1));
    return () => { unsubDb(); unsubUser(); };
  }, []);

  // Profile edits (name/gym/specialties/bio) flow in as new props.
  useEffect(() => {
    if (coachProfileProp) setProfile(coachProfileProp);
  }, [coachProfileProp]);

  const refresh = async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      const [links, unread, followerRows, fresh] = await Promise.all([
        fetchLinks(),
        fetchUnreadMap(),
        fetchMyFollowers({ force: !quiet }).catch(() => []),
        getCoachProfile().catch(() => null),
      ]);
      coachDb.setLinks(links);
      const liveIds = links.filter((l) => isLinkLive(l)).map((l) => l.clientId);
      const profiles = await fetchClientProfiles(liveIds);
      profiles.forEach((p) => coachDb.setClientProfile(p.id, p));
      setUnreadMap(unread);
      setFollowers(followerRows);
      // Self-sufficient header: app-level profile may be missing offline on
      // first boot — refresh it here, keep the last good one on failure.
      if (fresh) setProfile(fresh);
      if (!quiet) await coachSync.syncNow();
    } catch {
      // offline — cached roster still renders below
    } finally {
      if (!quiet) setRefreshing(false);
    }
  };

  useEffect(() => {
    // Quiet mount: the cached roster paints instantly and fresh data streams
    // in via subscriptions. The spinner is reserved for pull-to-refresh.
    void refresh(true);
    // Live inbox: new requests, renewals and revokes stream in instead of
    // waiting for the next mount or manual pull-to-refresh. Quiet: no
    // spinner, no full re-sync — just the link/profile refresh.
    const unsubPairs = subscribePairChanges(() => {
      void refresh(true);
    });
    return unsubPairs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const links = coachDb.getLinks();
  const pending = links.filter((l) => l.status === 'pending');
  const active = links.filter((l) => isLinkLive(l));
  const expired = links.filter((l) => !isLinkLive(l) && l.status !== 'pending' && l.status !== 'revoked');

  // Membership gate: free covers 3 active clients, Standard 4–5, Pro 6+.
  // Accepts AND renewals both make a client active, so both are gated.
  // Existing clients are never dropped — only new adds are blocked.
  const gateForAdd = (): { ok: true } | { ok: false; need: Exclude<CoachTier, 'free'> } =>
    canCoachTakeClient(active.length, localDb.getUser());
  const seatsAllowed = maxClientsForPlan(activeCoachPlanId(localDb.getUser()));

  const handlePairAction = async (
    clientId: string,
    action: 'accept' | 'revoke' | 'renew',
    opts?: { months?: number; reply?: string }
  ): Promise<boolean> => {
    if (action !== 'revoke') {
      const gate = gateForAdd();
      if (!gate.ok) {
        setPaywallNeed(gate.need);
        setShowPremium(true);
        return false;
      }
    }
    setActionId(clientId);
    try {
      if (action === 'accept') await acceptLink(clientId, opts?.months ?? 3, opts?.reply);
      else if (action === 'renew') await renewLink(clientId);
      else await revokeLink(clientId);
      await refresh();
      return true;
    } catch {
      // offline — retry from pull-to-refresh
      return false;
    } finally {
      setActionId(null);
    }
  };

  const openAcceptSheet = (clientId: string) => {
    setAcceptMonths(3);
    setAcceptReply('');
    setAcceptTarget(clientId);
  };

  const confirmAccept = async () => {
    if (!acceptTarget) return;
    const ok = await handlePairAction(acceptTarget, 'accept', { months: acceptMonths, reply: acceptReply });
    if (ok) {
      setAcceptTarget(null);
      setAcceptReply('');
    }
  };

  const roster = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = active.map((link) => {
      const profile = coachDb.getClientProfile(link.clientId);
      const sessions = coachDb
        .getSessions(link.clientId)
        .filter((s) => s.status === 'completed' && !s.deletedAt)
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
      const last: WorkoutSession | undefined = sessions[0];
      const weekAgo = Date.now() - 7 * DAY_MS;
      const weekSets = coachDb
        .getSets(link.clientId)
        .filter((s) => !s.deletedAt && new Date(s.performedAt || s.createdAt).getTime() >= weekAgo)
        .length;
      const loggedDays = new Set(
        coachDb
          .getFoodLogs(link.clientId)
          .filter((l) => !l.deletedAt && l.kcal > 0 && new Date(l.date).getTime() >= weekAgo)
          .map((l) => l.date)
      ).size;
      const lastActivity = Math.max(
        last ? new Date(last.startedAt).getTime() : 0,
        ...coachDb.getFoodLogs(link.clientId).map((l) => new Date(l.date).getTime()),
        0
      );
      return {
        clientId: link.clientId,
        name: profile?.name?.trim() ? profile!.name : 'Athlete',
        avatarUrl: profile?.avatarUrl ?? null,
        last,
        weekSets,
        adherence: Math.round((loggedDays / 7) * 100),
        lastActivity,
        daysLeft: programDaysLeft(link),
      };
    });
    rows.sort((a, b) => b.lastActivity - a.lastActivity);
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [links, search]);

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 96, paddingTop: SPACING.md }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={tokens.textSecondary} />
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <ExpoImage
                source={require('../../../assets/splash.png')}
                style={{ width: 32, height: 32, borderRadius: 16 }}
                contentFit="contain"
                accessibilityLabel="REPLOOP Coach logo"
              />
              <Text style={{ fontSize: 20, fontWeight: '800', letterSpacing: -0.5, color: tokens.textPrimary }}>
                REPLOOP COACH
              </Text>
            </View>
            <Text style={{ fontSize: 12, marginTop: 4, color: tokens.textSecondary }}>
              {coachName} · {active.length} active
            </Text>
          </View>

          <Pressable
            ref={avatarButtonRef}
            onPress={() => setIsMenuOpen(!isMenuOpen)}
            style={({ pressed }) => [
              {
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                backgroundColor: tokens.surfaceElevated,
                borderColor: tokens.border,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            {profile?.avatarUrl ? (
              <ExpoImage
                source={{ uri: profile.avatarUrl }}
                style={{ width: 44, height: 44, borderRadius: 22 }}
                contentFit="cover"
                accessibilityLabel={`${coachName} profile picture`}
              />
            ) : (
              <Text style={{ fontSize: 16, fontWeight: '700', color: tokens.textPrimary }}>
                {initialsOf(coachName)}
              </Text>
            )}
          </Pressable>

          <AnchoredMenu
            isOpen={isMenuOpen}
            onClose={() => setIsMenuOpen(false)}
            anchorRef={avatarButtonRef}
            items={[
              { label: 'Profile', onPress: onOpenProfile },
              { label: 'Get Premium', onPress: () => { setIsMenuOpen(false); setPaywallNeed('standard'); setShowPremium(true); } },
              { label: `Invite code: ${inviteCode || '••••••'}`, onPress: () => setIsInviteOpen(true) },
              { label: 'Settings', onPress: onOpenSettings },
              { label: 'Logout', destructive: true, onPress: onLogout },
            ]}
          />
          <Dialog
            isOpen={isInviteOpen}
            onClose={() => setIsInviteOpen(false)}
            title="Invite code"
            description="Clients enter this in REPLOOP to pair with you."
            confirmText="Done"
            onConfirm={() => setIsInviteOpen(false)}
          >
            <Text style={{ fontSize: 30, fontWeight: '800', letterSpacing: 4, color: tokens.textPrimary, textAlign: 'center' }}>
              {inviteCode || '••••••'}
            </Text>
          </Dialog>
        </View>

        {/* Profile header (Instagram-style): avatar + followers/clients,
            then name, gym, bio, specialties + edit */}
        <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View
              style={{
                width: 76, height: 76, borderRadius: 38,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: tokens.accent,
                borderWidth: 2, borderColor: tokens.border,
              }}
            >
              {profile?.avatarUrl ? (
                <ExpoImage
                  source={{ uri: profile.avatarUrl }}
                  style={{ width: 76, height: 76, borderRadius: 38 }}
                  contentFit="cover"
                  accessibilityLabel={`${profile.name || coachName} profile picture`}
                />
              ) : (
                <Text style={{ fontWeight: '800', fontSize: 24, color: tokens.onAccent }}>
                  {initialsOf(profile?.name || coachName)}
                </Text>
              )}
            </View>
            <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'space-around' }}>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: tokens.textPrimary }}>
                  {followers.length}
                </Text>
                <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                  Followers
                </Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: tokens.textPrimary }}>
                  {active.length}
                </Text>
                <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                  Clients
                </Text>
              </View>
            </View>
          </View>
          <View>
            <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }} numberOfLines={1}>
              {profile?.name?.trim() ? profile!.name : coachName}
            </Text>
            {profile?.gym?.trim() ? (
              <Text style={{ fontSize: 13, marginTop: 2, color: tokens.textSecondary }} numberOfLines={1}>
                {profile!.gym}
              </Text>
            ) : null}
            {profile?.bio?.trim() ? (
              <Text style={{ fontSize: 13, marginTop: 4, lineHeight: 18, color: tokens.textPrimary }}>
                {profile!.bio}
              </Text>
            ) : null}
            {(profile?.specialties?.length ?? 0) > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {profile!.specialties.map((s) => (
                  <View
                    key={s}
                    style={{
                      paddingHorizontal: 10, paddingVertical: 5,
                      borderRadius: 999, borderWidth: 1,
                      borderColor: tokens.border,
                      backgroundColor: tokens.surfaceElevated,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: tokens.textSecondary }}>
                      {s}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button size="sm" variant="success" fullWidth onPress={() => setIsInviteOpen(true)}>
                Invite Client
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button size="sm" variant="secondary" fullWidth onPress={onOpenProfile}>
                Edit Profile
              </Button>
            </View>
          </View>
        </Card>

        {/* Pending requests */}
        {pending.length > 0 && (
          <Card style={{ gap: SPACING.elementGap }}>
            <SectionHeader title="Requests" subtitle={`${pending.length} waiting`} />
            {pending.map((link) => {
              const profile = coachDb.getClientProfile(link.clientId);
              const busy = actionId === link.clientId;
              const requestName = link.requestName?.trim() || profile?.name?.trim() || '';
              const waDigits = (link.requestContact || '').replace(/\D/g, '');
              return (
                <View
                  key={link.clientId}
                  style={{
                    gap: 8, padding: 12,
                    borderRadius: BORDER_RADIUS.md, borderWidth: 1,
                    borderColor: tokens.border, backgroundColor: tokens.surfaceElevated,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View
                      style={{
                        width: 44, height: 44, borderRadius: 22,
                        alignItems: 'center', justifyContent: 'center',
                        backgroundColor: tokens.surfaceElevated,
                        borderWidth: 1, borderColor: tokens.border,
                      }}
                    >
                      {profile?.avatarUrl ? (
                        <ExpoImage source={{ uri: profile.avatarUrl }} style={{ width: 44, height: 44, borderRadius: 22 }} contentFit="cover" />
                      ) : (
                        <Text style={{ fontWeight: '800', color: tokens.textPrimary }}>
                          {initialsOf(requestName || profile?.name)}
                        </Text>
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                        {requestName || 'New client'}
                      </Text>
                      <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                        Requested {relDay(link.createdAt)}
                      </Text>
                    </View>
                  </View>
                  {link.requestContact?.trim() ? (
                    <Pressable
                      onPress={() => {
                        if (waDigits) void Linking.openURL(`https://wa.me/${waDigits}`).catch(() => {});
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Chat on WhatsApp: ${link.requestContact.trim()}`}
                      style={({ pressed }) => ({
                        flexDirection: 'row', alignItems: 'center', gap: 8,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Phone size={14} color={tokens.success} />
                      <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.success }} numberOfLines={1}>
                        {link.requestContact.trim()}
                      </Text>
                    </Pressable>
                  ) : null}
                  {link.requestGoals?.trim() ? (
                    <View
                      style={{
                        flexDirection: 'row', gap: 8, padding: 10,
                        borderRadius: 12, borderWidth: 1,
                        borderColor: tokens.border,
                        backgroundColor: tokens.surface,
                      }}
                    >
                      <Target size={14} color={tokens.accent} style={{ marginTop: 2 }} />
                      <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: tokens.textPrimary }}>
                        {link.requestGoals.trim()}
                      </Text>
                    </View>
                  ) : null}
                  {link.requestMessage ? (
                    <View
                      style={{
                        padding: 10,
                        borderRadius: 12, borderWidth: 1,
                        borderColor: tokens.border,
                        backgroundColor: tokens.surface,
                      }}
                    >
                      <Text style={{ fontSize: 13, lineHeight: 18, color: tokens.textPrimary }}>
                        “{link.requestMessage}”
                      </Text>
                    </View>
                  ) : null}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Button
                        size="sm"
                        fullWidth
                        variant="success"
                        onPress={() => openAcceptSheet(link.clientId)}
                        disabled={busy}
                      >
                        Accept
                      </Button>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        size="sm"
                        fullWidth
                        variant="secondary"
                        onPress={() => void handlePairAction(link.clientId, 'revoke')}
                        disabled={busy}
                      >
                        Decline
                      </Button>
                    </View>
                  </View>
                </View>
              );
            })}
          </Card>
        )}

        {/* Client seats: free covers 3, Standard 5, Pro unlimited */}
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
              {active.length} of {seatsAllowed === null ? '∞' : seatsAllowed} client seats
            </Text>
            {seatsAllowed !== null && active.length >= seatsAllowed && (
              <Pressable
                onPress={() => { setPaywallNeed(active.length + 1 > COACH_STANDARD_CLIENT_LIMIT ? 'pro' : 'standard'); setShowPremium(true); }}
                accessibilityLabel="Upgrade membership"
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: tokens.premium ?? tokens.accent }}>
                  Upgrade
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
            {seatsAllowed === null || active.length < seatsAllowed
              ? 'Free covers 3 clients · Standard unlocks 4–5 · Pro is unlimited.'
              : 'Seat limit reached — upgrade to take more clients.'}
          </Text>
        </Card>

        {/* Clients */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader
            title={`Clients (${roster.length})`}
            subtitle={roster.length > 0 ? 'Sorted by recent activity' : undefined}
          />
          {active.length > 3 && (
            <Input
              placeholder="Search clients…"
              value={search}
              onChange={setSearch}
            />
          )}
          {roster.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 20, gap: 4 }}>
              <View
                style={{
                  width: 56, height: 56, borderRadius: 28,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: tokens.surfaceElevated,
                  borderWidth: 1, borderColor: tokens.border,
                  marginBottom: 8,
                }}
              >
                <UserPlus size={24} color={tokens.textSecondary} />
              </View>
              <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }}>
                No clients yet
              </Text>
              <Text style={{ fontSize: 12, marginTop: 4, textAlign: 'center', color: tokens.textSecondary }}>
                Share your invite code — requests appear above for approval.
              </Text>
              <Button
                size="sm"
                variant="success"
                onPress={() => setIsInviteOpen(true)}
                style={{ marginTop: 12 }}
              >
                Show Invite Code
              </Button>
            </View>
          ) : (
            roster.map((row, idx) => (
              <Pressable
                key={row.clientId}
                onPress={() => {
                  setSelectedClientId(row.clientId);
                  onOpenClient(row.clientId);
                }}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View
                  style={{
                    flexDirection: 'row', alignItems: 'center', gap: 12,
                    paddingVertical: 10,
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: tokens.border,
                  }}
                >
                  <View
                    style={{
                      width: 48, height: 48, borderRadius: 24,
                      alignItems: 'center', justifyContent: 'center',
                      backgroundColor: tokens.accent,
                    }}
                  >
                    {row.avatarUrl ? (
                      <ExpoImage
                        source={{ uri: row.avatarUrl }}
                        style={{ width: 48, height: 48, borderRadius: 24 }}
                        contentFit="cover"
                        accessibilityLabel={`${row.name} profile picture`}
                      />
                    ) : (
                      <Text style={{ fontWeight: '800', fontSize: 16, color: tokens.onAccent }}>
                        {initialsOf(row.name)}
                      </Text>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: tokens.textPrimary, flex: 1 }} numberOfLines={1}>
                        {row.name}
                      </Text>
                      {(unreadMap[row.clientId] || 0) > 0 && (
                        <View
                          style={{
                            minWidth: 20, height: 20, borderRadius: 10,
                            backgroundColor: tokens.accent,
                            alignItems: 'center', justifyContent: 'center',
                            paddingHorizontal: 6,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '800', color: tokens.onAccent }}>
                            {unreadMap[row.clientId]}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }} numberOfLines={1}>
                      {row.last ? `${row.last.name} · ${relDay(row.last.startedAt)}` : 'No workouts yet'}
                    </Text>
                    <Text style={{ fontSize: 12, marginTop: 1, color: tokens.textSecondary }}>
                      {row.weekSets} sets this week · {row.adherence}% diet logged · {row.daysLeft}d left
                    </Text>
                  </View>
                  <ChevronRight size={18} color={tokens.textDisabled} />
                </View>
              </Pressable>
            ))
          )}
        </Card>
        {/* Expired programs */}
        {expired.length > 0 && (
          <Card style={{ gap: SPACING.elementGap }}>
            <SectionHeader title="Ended programs" subtitle="Renew keeps the program length" />
            {expired.map((link) => {
              const profile = coachDb.getClientProfile(link.clientId);
              const busy = actionId === link.clientId;
              return (
                <View
                  key={link.clientId}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
                >
                  <View
                    style={{
                      width: 44, height: 44, borderRadius: 22,
                      alignItems: 'center', justifyContent: 'center',
                      backgroundColor: tokens.surfaceElevated,
                      borderWidth: 1, borderColor: tokens.border,
                    }}
                  >
                    <Text style={{ fontWeight: '800', color: tokens.textPrimary }}>
                      {initialsOf(profile?.name)}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                      {profile?.name?.trim() ? profile!.name : 'Athlete'}
                    </Text>
                    <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                      Program ended · history kept, chat read-only
                      {link.programMonths ? ` · was ${link.programMonths} month${link.programMonths === 1 ? '' : 's'}` : null}
                    </Text>
                  </View>
                  <Button
                    size="sm"
                    variant="success"
                    onPress={() => void handlePairAction(link.clientId, 'renew')}
                    disabled={busy}
                  >
                    Renew
                  </Button>
                </View>
              );
            })}
          </Card>
        )}

        {/* Followers (counts + dates only — names stay private) */}
        {followers.length > 0 && (
          <Card style={{ gap: SPACING.elementGap }}>
            <SectionHeader title="Followers" subtitle={`${followers.length} following`} />
            {followers.slice(0, 5).map((f) => (
              <View
                key={f.clientId}
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
                  Athlete
                </Text>
                <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                  Following since {relDay(f.createdAt)}
                </Text>
              </View>
            ))}
            {followers.length > 5 && (
              <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                +{followers.length - 5} more
              </Text>
            )}
          </Card>
        )}
      </ScrollView>
      <CoachPremiumSheet
        isOpen={showPremium}
        onClose={() => setShowPremium(false)}
        need={paywallNeed}
      />
      <BottomSheet
        isOpen={acceptTarget !== null}
        onClose={() => setAcceptTarget(null)}
        title="Accept request"
        size="md"
      >
        <View style={{ gap: SPACING.elementGap, paddingBottom: SPACING.md }}>
          <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
            Set the program length and say hello — the reply lands in your new chat.
          </Text>
          <NumberInput
            label="Program duration"
            value={acceptMonths}
            onChange={setAcceptMonths}
            min={1}
            max={36}
            step={1}
            unit={acceptMonths === 1 ? 'month' : 'months'}
          />
          <Input
            label="Welcome reply (optional)"
            value={acceptReply}
            onChange={setAcceptReply}
            placeholder="Welcome aboard! First session on Monday…"
            multiline
            numberOfLines={3}
            maxLength={500}
          />
          <Button
            fullWidth
            onPress={confirmAccept}
            disabled={actionId !== null}
          >
            {actionId ? 'Accepting…' : `Accept · ${acceptMonths} month${acceptMonths === 1 ? '' : 's'}`}
          </Button>
        </View>
      </BottomSheet>
    </Screen>
  );
};
