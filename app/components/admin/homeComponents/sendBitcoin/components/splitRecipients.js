import { StyleSheet, View } from 'react-native';
import GetThemeColors from '../../../../../hooks/themeColors';
import ContactAvatar from '../../contacts/internalComponents/contactAvatar';
import { useImageCache } from '../../../../../../context-store/imageCache';

// "Ana, Ben and 2 more" for a split's recipients ({ contact } entries).
export function formatSplitNames(recipients = [], t) {
  const names = recipients.map(
    r =>
      String(r?.contact?.name || r?.contact?.uniqueName || '')
        .trim()
        .split(/\s+/)[0],
  );
  const [first = '', second, third] = names;
  if (names.length <= 1)
    return t('wallet.sendPages.reviewParts.splitNamesOne', { first });
  if (names.length === 2)
    return t('wallet.sendPages.reviewParts.splitNamesTwo', { first, second });
  if (names.length === 3)
    return t('wallet.sendPages.reviewParts.splitNamesThree', {
      first,
      second,
      third,
    });
  return t('wallet.sendPages.reviewParts.splitNamesMore', {
    first,
    second,
    third,
    count: names.length - 3,
  });
}

// Up to three overlapping avatars for a split's recipient row.
export function SplitAvatars({ contacts = [], size = 35, fontSize = 12 }) {
  const { cache } = useImageCache();
  const { tokens } = GetThemeColors();
  return (
    <View style={styles.avatars}>
      {contacts.slice(0, 3).map(({ contact }, index) => (
        <View
          key={contact?.uuid || index}
          style={[
            styles.avatarRing,
            { backgroundColor: tokens.surface, borderRadius: size },
            index > 0 && styles.avatarOverlap,
          ]}
        >
          <ContactAvatar
            name={contact?.name || contact?.uniqueName}
            seed={contact?.uuid}
            address={contact?.receiveAddress}
            updated={cache[contact?.uuid]?.updated}
            uri={cache[contact?.uuid]?.localUri}
            size={size}
            fontSize={fontSize}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  avatars: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { padding: 1 },
  avatarOverlap: { marginLeft: -8 },
});
