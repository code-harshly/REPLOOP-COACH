import React from 'react';
import { View, Text, ScrollView, Pressable, Linking, Alert } from 'react-native';
import { useTheme } from '../../theme/tokens';
import type { ThemeMode } from '../../types';
import {
  Card,
  Button,
  SegmentedControl,
  ListRow,
  SectionHeader,
  Screen,
} from '../../components/ui/BasicComponents';
import { SPACING } from '../../theme/spacing';
import { ChevronLeft, LogOut } from 'lucide-react-native';

interface CoachSettingsScreenProps {
  onBack: () => void;
  onLogout: () => void;
  onOpenProfile: () => void;
}

export const CoachSettingsScreen: React.FC<CoachSettingsScreenProps> = ({
  onBack,
  onLogout,
  onOpenProfile,
}) => {
  const { mode, setMode, tokens } = useTheme();

  return (
    <Screen style={{ paddingTop: 4 }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 60, paddingTop: SPACING.md }}
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: SPACING.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable
              onPress={onBack}
              accessibilityLabel="Back"
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: tokens.surfaceElevated,
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <ChevronLeft size={20} color={tokens.textPrimary} />
            </Pressable>
            <View>
              <Text style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: tokens.textPrimary }}>
                Settings
              </Text>
              <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }}>
                Preferences & account
              </Text>
            </View>
          </View>
          <Button size="sm" variant="secondary" onPress={onBack}>
            Done
          </Button>
        </View>

        {/* Appearance */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Appearance" subtitle="Theme selection" />
          <SegmentedControl
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            value={mode}
            onChange={(val) => setMode(val as ThemeMode)}
          />
        </Card>

        {/* Account */}
        <Card style={{ gap: SPACING.xs }}>
          <SectionHeader title="Account" />
          <ListRow title="Coach Profile" onPress={onOpenProfile} borderBottom={false} />
        </Card>

        <Card style={{ gap: SPACING.xs }}>
          <SectionHeader title="Exercise library" subtitle="Data and illustrations by RepDB" />
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Exercise data by RepDB, opens repdb.co"
            onPress={() => {
              void Linking.openURL('https://repdb.co').catch(() => {
                Alert.alert('Could not open link', 'Visit https://repdb.co to learn about RepDB exercise data.');
              });
            }}
            style={{ paddingVertical: 8 }}
          >
            <Text style={{ color: tokens.accent, fontSize: 13, fontWeight: '700' }}>
              Exercise data and illustrations by RepDB
            </Text>
          </Pressable>
        </Card>

        {/* Sign out */}
        <Card style={{ gap: SPACING.elementGap }}>
          <Button variant="secondary" fullWidth onPress={onLogout}>
            <LogOut size={16} color={tokens.textPrimary} />
            <Text style={{ marginLeft: 8, fontWeight: '700', color: tokens.textPrimary }}>Sign Out</Text>
          </Button>
        </Card>
      </ScrollView>
    </Screen>
  );
};
