import { StyleSheet, View } from 'react-native';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { ThemeText } from '../../../../functions/CustomElements';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../../../context-store/theme';
import SheetHeader from '../../../../functions/CustomElements/redesign/SheetHeader';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import ContactAvatar from './internalComponents/contactAvatar';
import formatDate from '../../../../functions/formatDate';
import { TYPE } from '../../../../constants';

// "Today" / "Yesterday" / "Oct 2", same titles as the contact history.
const dayLabel = timestamp => formatDate(timestamp, 'day');

// "Full message" sheet: title, the payment it belongs to (avatar, "Alex sent
// you $25.00", "Today · 12:40 PM"), then the note in a grey bubble. Long notes
// scroll inside the bubble.
export default function ExpandedMessageHalfModal({
  message,
  selectedContact,
  txParsed,
  amount,
  isWaitingToArrive,
  timestamp,
}) {
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const name = selectedContact?.name || selectedContact?.uniqueName;

  const label = (key, values) =>
    t(`contacts.internalComponents.contactsTransactions.${key}`, values);
  const title = txParsed?.isRequest
    ? label(txParsed.didSend ? 'youRequested' : 'requestedAmount', {
        name,
        amount,
      })
    : txParsed?.didSend
    ? `${label('youPaid', { name })} ${amount}`
    : amount
    ? `${label('theySentYou', { name })} ${amount}`
    : label('paymentFrom', { name }); // the wallet has not received it (yet)

  const time = formatDate(timestamp, 'time');

  return (
    <View style={styles.container}>
      <SheetHeader first title={t('contacts.expandedMessageHalfModal.title')} />
      <View style={styles.listCard}>
        <ListRow
          minHeight={40}
          paddingVertical={0}
          titleStyle={styles.rowTitle}
          titleLines={2}
          lead={
            <ContactAvatar
              name={name}
              seed={selectedContact?.uuid}
              address={selectedContact?.receiveAddress}
              size={40}
              fontSize={14}
            />
          }
          title={title}
          sub={[
            isWaitingToArrive && label('waitingToArrive'),
            dayLabel(timestamp),
            time,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      </View>
      <CustomScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.card,
          { backgroundColor: tokens.ground },
        ]}
      >
        <ThemeText
          variant="body"
          styles={styles.message}
          content={
            message || t('contacts.expandedMessageHalfModal.noDescription')
          }
        />
      </CustomScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  rowTitle: { ...TYPE.body },
  scroll: { marginTop: 16, flexGrow: 0 },
  listCard: { marginBottom: 10 },
  card: {
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  message: { lineHeight: 24 },
});
