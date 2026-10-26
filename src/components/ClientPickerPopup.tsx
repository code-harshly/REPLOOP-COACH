import React from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { useTheme } from '../theme/tokens';
import { BottomSheet } from './ui/Modals';
import { coachDb } from '../db/coachDb';
import { isLinkLive, programDaysLeft } from '../types';
import { ChevronRight } from 'lucide-react-native';

const initialsOf = (name?: string) => {
  const first = name?.trim().split(' ')[0] || '';
  if (!first) return 'AT';
  return first.slice(0, 2).toUpperCase();
};

interface ClientPickerPopupProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (clientId: string) => void;
  title?: string;
}

/**
 * Shared assign/share target picker: lists live clients, replacing the
 * per-screen client-chips row. Caller closes the sheet in onSelect.
 */
export const ClientPickerPopup: React.FC<ClientPickerPopupProps> = ({
  isOpen,
  onClose,
  onSelect,
  title = 'Select client',
}) => {
  const { tokens } = useTheme();
  const links = coachDb.getLinks().filter((l) => isLinkLive(l));

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title={title} size="md">
      <View style={styles.content}>
        {links.length === 0 ? (
          <Text style={[styles.emptyText, { color: tokens.textSecondary }]}>
            No active clients yet. Pair with a client from Home first.
          </Text>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} style={styles.list}>
            {links.map((link) => {
              const profile = coachDb.getClientProfile(link.clientId);
              const name = profile?.name?.trim() || 'Athlete';
              const days = programDaysLeft(link);
              return (
                <Pressable
                  key={link.clientId}
                  onPress={() => onSelect(link.clientId)}
                  style={({ pressed }) => [
                    styles.row,
                    {
                      backgroundColor: tokens.surfaceElevated,
                      borderColor: tokens.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <View style={[styles.avatar, { backgroundColor: tokens.accent, overflow: 'hidden' }]}>
                    {profile?.avatarUrl ? (
                      <ExpoImage
                        source={{ uri: profile.avatarUrl }}
                        style={{ width: '100%', height: '100%' }}
                        contentFit="cover"
                        accessibilityLabel={`${name} profile picture`}
                      />
                    ) : (
                      <Text style={[styles.avatarText, { color: tokens.onAccent }]}>
                        {initialsOf(name)}
                      </Text>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.name, { color: tokens.textPrimary }]} numberOfLines={1}>
                      {name}
                    </Text>
                    <Text style={[styles.meta, { color: tokens.textSecondary }]}>
                      {days}d left in program
                    </Text>
                  </View>
                  <ChevronRight size={18} color={tokens.textSecondary} />
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  content: {
    gap: 12,
    paddingBottom: 8,
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 24,
    lineHeight: 19,
  },
  list: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontWeight: '800',
    fontSize: 14,
  },
  name: {
    fontSize: 14,
    fontWeight: '700',
  },
  meta: {
    fontSize: 11,
    marginTop: 1,
  },
});
