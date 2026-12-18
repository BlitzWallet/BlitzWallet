import { StyleSheet, TouchableOpacity, View } from 'react-native';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import { ThemeText } from '../../../../functions/CustomElements';
import { FONT } from '../../../../constants';

// Home's single-row cards: backup, connection error, tokens.
export default function HomeCard({ lead, title, sub, trailing, onPress }) {
  const Container = onPress ? TouchableOpacity : View;
  return (
    <ListCard style={styles.card}>
      <Container
        style={styles.cardContainer}
        onPress={onPress}
        accessibilityRole={onPress ? 'button' : undefined}
      >
        <View style={[styles.lead, { marginBottom: !!trailing ? 12 : 0 }]}>
          {lead}
          <View style={styles.text}>
            <ThemeText styles={styles.title} content={title} />
            {!!sub && (
              <ThemeText content={sub} variant="hint" styles={styles.sub} />
            )}
          </View>
        </View>
        {trailing}
      </Container>
    </ListCard>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 0 },
  cardContainer: { flex: 1, padding: 14 },
  lead: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  text: { flexShrink: 1 },
  title: {
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    fontSize: 15,
  },
  sub: { fontSize: 13, includeFontPadding: false },
});
