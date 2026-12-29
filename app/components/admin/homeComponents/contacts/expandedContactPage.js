import {
  View,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import {
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  FONT,
  MAX_WEB_CONTENT_WIDTH,
  TYPE,
} from '../../../../constants';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useMemo, useState } from 'react';
import {
  getReceivedContactPayments,
  sparkTransactionsEventEmitter,
  SPARK_TX_UPDATE_ENVENT_NAME,
} from '../../../../functions/spark/transactions';
import ContactsTransactionItem, {
  isIncomingPaymentClaim,
  isAwaitingMyPayment,
  findReceivedPayment,
} from './internalComponents/contactsTransactions';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import { useGlobalContacts } from '../../../../../context-store/globalContacts';
import GetThemeColors from '../../../../hooks/themeColors';
import { queueSetCashedMessages } from '../../../../functions/messaging/cachedMessages';
import FullLoadingScreen from '../../../../functions/CustomElements/loadingScreen';
import { useAppStatus } from '../../../../../context-store/appStatus';
import { useImageCache } from '../../../../../context-store/imageCache';
import { useServerTimeOnly } from '../../../../../context-store/serverTime';
import { useTranslation } from 'react-i18next';
import { useExpandedNavbar } from './hooks/useExpandedNavbar';
import { shareMessage } from '../../../../functions/handleShare';
import TopBar, {
  TOPBAR_SIDE,
} from '../../../../functions/CustomElements/redesign/TopBar';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import AdaptiveButtonRow from '../../../../functions/CustomElements/adaptiveButtonRow';
import CustomButton from '../../../../functions/CustomElements/button';
import ContactAvatar from './internalComponents/contactAvatar';
import { formatDisplayName } from './utils/formatListDisplayName';
import formatDate from '../../../../functions/formatDate';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

const MAX_TRANSACTIONS = 50;

const dayStart = time => {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

// Same Today / Yesterday / date titles as viewAllComponents/activityRow.js.
const dayTitle = start => formatDate(start, 'day');

// Newest-first messages -> sections [{ key, title, items }]: unpaid requests
// that await me first, then one block per local day. Each kind shows at most
// `limit`, so newer payments never push out a request I still have to answer.
export const buildSections = (transactions, limit, currentTime, t) => {
  const todayStart = dayStart(currentTime);
  const waiting = [];
  const sections = [];
  let section = null;
  let shown = 0;
  let hasMore = false;

  transactions.forEach((item, index) => {
    const entry = { item, index };
    if (isAwaitingMyPayment(item?.message) && !item.payIntentId) {
      if (waiting.length < limit) waiting.push(entry);
      else hasMore = true;
      return;
    }
    if (shown >= limit) {
      hasMore = true;
      return;
    }
    shown++;
    const start = dayStart(item.timestamp);
    if (!section || section.start !== start) {
      section = {
        key: String(start),
        start,
        title: dayTitle(start),
        items: [],
      };
      sections.push(section);
    }
    section.items.push(entry);
  });

  if (waiting.length) {
    sections.unshift({
      key: 'waiting',
      title: t('contacts.expandedContactPage.waitingOnYou'),
      items: waiting,
    });
  }
  return { sections, hasMore };
};

export default function ExpandedContactsPage(props) {
  const navigate = useNavigation();
  const { isConnectedToTheInternet } = useAppStatus();
  const { tokens } = GetThemeColors();
  const { decodedAddedContacts, globalContactsInformation, contactsMessags } =
    useGlobalContacts();
  const { cache } = useImageCache();
  const getServerTime = useServerTimeOnly();
  const currentTime = getServerTime();
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const { handleFavortie, handleSettings } = useExpandedNavbar();
  const selectedUUID = props?.route?.params?.uuid || props?.uuid;
  const myProfile = globalContactsInformation?.myProfile;
  const hideProfileImage = props?.hideProfileImage;

  const payText = t('constants.pay');
  const requestText = t('constants.request');

  const [selectedContact] = useMemo(
    () =>
      decodedAddedContacts.filter(contact => contact?.uuid === selectedUUID),
    [decodedAddedContacts, selectedUUID],
  );
  const imageData = cache[selectedContact?.uuid];
  const contactTransactions = contactsMessags[selectedUUID]?.messages || [];
  const isLNURLContact =
    selectedContact?.isLNURL && selectedContact.receiveAddress?.includes('@');
  const canShareProfile =
    !selectedContact?.isLNURL && !!selectedContact?.uniqueName;

  // Payments this contact says they sent, checked against what the wallet
  // actually received. null = still checking.
  const claimedTxids = contactTransactions
    .filter(m => isIncomingPaymentClaim(m.message) && m.message.txid)
    .map(m => m.message.txid)
    .join(',');
  const [receivedPayments, setReceivedPayments] = useState(null);
  useEffect(() => {
    let isActive = true;
    const load = () =>
      getReceivedContactPayments(
        claimedTxids ? claimedTxids.split(',') : [],
      ).then(found => isActive && setReceivedPayments(found));
    load();
    sparkTransactionsEventEmitter.on(SPARK_TX_UPDATE_ENVENT_NAME, load);
    return () => {
      isActive = false;
      sparkTransactionsEventEmitter.removeListener(
        SPARK_TX_UPDATE_ENVENT_NAME,
        load,
      );
    };
  }, [claimedTxids]);

  const [limit, setLimit] = useState(MAX_TRANSACTIONS);
  const { sections, hasMore } = useMemo(
    () => buildSections(contactTransactions, limit, currentTime, t),
    [contactTransactions, limit, currentTime, t],
  );

  useEffect(() => {
    //listening for messages when you're on the contact
    function updateSeenTransactions() {
      const newMessagesList = [];
      let consecutiveSeenCount = 0;
      const REQUIRED_CONSECUTIVE_SEEN = 100;

      for (let i = 0; i < contactTransactions.length; i++) {
        const msg = contactTransactions[i];

        if (msg.message.wasSeen) {
          consecutiveSeenCount++;
          if (consecutiveSeenCount >= REQUIRED_CONSECUTIVE_SEEN) {
            break;
          }
        } else {
          consecutiveSeenCount = 0;
          newMessagesList.push({
            ...msg,
            message: { ...msg.message, wasSeen: true },
          });
        }
      }

      if (!newMessagesList.length) return;

      queueSetCashedMessages({
        newMessagesList,
        myPubKey: globalContactsInformation.myProfile.uuid,
      });
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        updateSeenTransactions();
      });
    });
  }, [contactTransactions]);

  const header = (
    <View style={styles.header}>
      {!hideProfileImage && (
        <TouchableOpacity
          activeOpacity={canShareProfile ? 0.2 : 1}
          onPress={() => {
            if (!canShareProfile) return;
            shareMessage({
              message: `${t('share.contact')}\nhttps://blitzwalletapp.com/u/${
                selectedContact?.uniqueName
              }`,
            });
          }}
          style={styles.avatar}
        >
          <ContactAvatar
            name={selectedContact?.name || selectedContact?.uniqueName}
            seed={selectedContact?.uuid}
            updated={imageData?.updated}
            uri={imageData?.localUri}
            address={selectedContact?.receiveAddress}
            size={88}
            fontSize={88 / 3}
          />
        </TouchableOpacity>
      )}

      <ThemeText
        styles={[styles.nameText, !hideProfileImage && styles.nameGap]}
        content={formatDisplayName(selectedContact) || t('constants.annonName')}
      />

      {selectedContact?.uniqueName && (
        <ThemeText
          styles={[styles.usernameText, { color: tokens.muted }]}
          content={`@${selectedContact.uniqueName}`}
        />
      )}

      {isLNURLContact && (
        <ThemeText
          styles={[styles.usernameText, { color: tokens.muted }]}
          content={`@${selectedContact.receiveAddress.split('@')[1]}`}
        />
      )}
    </View>
  );

  const history = contactTransactions.length ? (
    <>
      {sections.map((section, sectionIndex) => (
        <View key={section.key}>
          <SectionHeader
            title={section.title}
            style={sectionIndex === 0 ? styles.firstSection : undefined}
          />
          <ListCard>
            {section.items.map(({ item, index }) => (
              <ContactsTransactionItem
                // Not the position: a new message would move the loading
                // state onto another request.
                key={item.message?.uuid ?? index}
                transaction={item}
                id={index}
                selectedContact={selectedContact}
                myProfile={myProfile}
                currentTime={currentTime}
                imageData={imageData}
                isCheckingPayments={!receivedPayments}
                receivedPayment={findReceivedPayment(
                  contactTransactions,
                  index,
                  receivedPayments,
                )}
              />
            ))}
          </ListCard>
        </View>
      ))}
      {hasMore && (
        <CustomButton
          buttonStyles={styles.loadMore}
          actionFunction={() => setLimit(prev => prev + MAX_TRANSACTIONS)}
          textContent={t('constants.loadMore')}
          size={'regular'}
          tone={'secondary'}
        />
      )}
    </>
  ) : (
    <View style={styles.empty}>
      <EmptyState
        icon="ArrowLeftRight"
        title={t('contacts.expandedContactPage.noTransactions')}
      />
    </View>
  );

  if (hideProfileImage) {
    return (
      <View style={styles.flex}>
        <View style={styles.flex}>
          {!selectedContact ? (
            <FullLoadingScreen
              text={t('contacts.expandedContactPage.loadingContactError')}
              textStyles={{ testAlign: 'center' }}
            />
          ) : (
            <>
              {header}
              {history}
            </>
          )}
        </View>
      </View>
    );
  }

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          sideWidth={TOPBAR_SIDE.twoIcons}
          fade
          right={
            selectedContact && (
              <View style={styles.topBar}>
                <IconButton
                  icon={'Star'}
                  label="contacts.expandedContactPage.favoriteLabel"
                  onPress={() => {
                    handleFavortie({ selectedContact });
                  }}
                  fill={selectedContact?.isFavorite}
                />
                <IconButton
                  label="contacts.expandedContactPage.editLabel"
                  onPress={() => handleSettings({ selectedContact })}
                  icon={'Pencil'}
                />
              </View>
            )
          }
        />
        {!selectedContact ? (
          <FullLoadingScreen
            text={t('contacts.expandedContactPage.loadingContactError')}
            textStyles={{ testAlign: 'center' }}
          />
        ) : (
          <CustomScrollView
            style={styles.flex}
            contentContainerStyle={styles.listContent}
          >
            {header}
            {history}
          </CustomScrollView>
        )}
        {selectedContact && (
          <BottomActions>
            <AdaptiveButtonRow
              pill
              labels={[requestText, payText]}
              containerStyle={styles.buttonContainer}
            >
              {({ buttonStyle }) => (
                <>
                  <CustomButton
                    buttonStyles={buttonStyle}
                    enableElipsis={false}
                    textContent={requestText}
                    actionFunction={() => {
                      if (selectedContact.isLNURL) {
                        navigate.navigate('ErrorScreen', {
                          errorMessage: t(
                            'contacts.expandedContactPage.requestLNURLError',
                          ),
                        });
                        return;
                      }
                      if (!isConnectedToTheInternet) {
                        navigate.navigate('ErrorScreen', {
                          errorMessage: t('errormessages.nointernet'),
                        });
                        return;
                      }
                      navigate.navigate('SendAndRequestPage', {
                        selectedContact: selectedContact,
                        paymentType: 'request',
                        imageData,
                      });
                    }}
                    size={'regular'}
                    tone={'secondary'}
                  />
                  <CustomButton
                    buttonStyles={buttonStyle}
                    enableElipsis={false}
                    textContent={payText}
                    actionFunction={() => {
                      if (!isConnectedToTheInternet) {
                        navigate.navigate('ErrorScreen', {
                          errorMessage: t('errormessages.nointernet'),
                        });
                        return;
                      }
                      navigate.navigate('SendAndRequestPage', {
                        selectedContact: selectedContact,
                        paymentType: 'send',
                        imageData,
                        endReceiveType: 'BTC',
                      });
                    }}
                    size={'regular'}
                  />
                </>
              )}
            </AdaptiveButtonRow>
          </BottomActions>
        )}
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  topBar: {
    flexDirection: 'row',
    gap: 8,
  },
  buttonContainer: {
    width: '100%',
    gap: 10,
    marginTop: CONTENT_KEYBOARD_OFFSET,
  },
  flex: { flex: 1 },
  listContent: { paddingTop: FADE_TOP, paddingBottom: FADE },
  header: { alignItems: 'center', marginTop: 8 },
  avatar: { ...CENTER },
  nameText: {
    fontFamily: FONT.Title_Medium,
    ...TYPE.title,
    textAlign: 'center',
    includeFontPadding: false,
  },
  nameGap: { marginTop: 14 },
  usernameText: {
    ...TYPE.body,
    textAlign: 'center',
    includeFontPadding: false,
  },
  // 28 above the first group (design), SectionHeader's own margin is 24/16.
  firstSection: { marginTop: 28 },
  empty: { marginTop: 40 },
  loadMore: { width: '100%', marginTop: 16 },
});
