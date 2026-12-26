import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { ICONS } from '../../../../constants';
import { useTheme } from '../../../../../context-store/theme';
import { platformName } from '../../../../functions/peer/constants';
import { ThemeText } from '../../../../functions/CustomElements';
import ContactAvatar from '../contacts/internalComponents/contactAvatar';

// Artwork with no background of its own, or a white one: always on white so it
// stays readable in the dark themes.
const ON_WHITE = { paypal: 0.16, upi: 0.16, revolut: 0 };
const tileRadius = size => size * 0.22;

// A payment app's logo tile; apps without artwork show their first letter.
export default function PlatformLogo({ platform, size = 36 }) {
  const { tokens } = useTheme();
  const tile = { width: size, height: size, borderRadius: tileRadius(size) };
  const source = ICONS[`app_${platform}`];
  if (source)
    return (
      <View
        style={[
          tile,
          styles.artwork,
          platform in ON_WHITE && {
            backgroundColor: '#FFFFFF',
            padding: size * ON_WHITE[platform],
          },
        ]}
      >
        <Image style={styles.image} source={source} contentFit="contain" />
      </View>
    );
  return (
    <View style={[tile, styles.letter, { backgroundColor: tokens.disc }]}>
      <ThemeText
        allowFontScaling={false}
        styles={{ fontSize: size * 0.42, includeFontPadding: false }}
        content={platformName(platform || '?').charAt(0)}
      />
    </View>
  );
}

// Initials of whoever is paid, with the app they are paid on in the corner.
export function PayeeAvatar({ label, platform, size = 40, ringColor }) {
  const { tokens } = useTheme();
  const badge = Math.round(size * 0.36);
  const name = String(label || '').replace(/^[@$]/, '');
  return (
    <View>
      <ContactAvatar
        name={name}
        seed={`${platform}:${name}`}
        size={size}
        fontSize={Math.round(size * 0.34)}
      />
      <View
        style={[
          styles.badge,
          {
            borderRadius: tileRadius(badge) + 2,
            backgroundColor: ringColor || tokens.surface,
          },
        ]}
      >
        <PlatformLogo platform={platform} size={badge} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  artwork: { overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  letter: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    right: -5,
    bottom: -5,
    padding: 2,
  },
});
