import { StyleSheet, View } from 'react-native';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import { ThemeText } from '../../../../functions/CustomElements';
import { FONT } from '../../../../constants';

// Home's single-row cards: backup, connection error, tokens.
export default function HomeCard({ lead, title, sub, trailing, onPress }) {
  return (
    <ListCard style={styles.card}>
      <View style={styles.cardContainer}>
        <View style={styles.lead}>
          {lead}
          <View style={styles.text}>
            <ThemeText styles={styles.title} content={title} />
            {!!sub && (
              <ThemeText content={sub} variant="hint" styles={styles.sub} />
            )}
          </View>
        </View>
        {trailing}
      </View>
    </ListCard>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 14, paddingVertical: 14 },
  cardContainer: { flex: 1 },
  lead: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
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
