import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import CustomButton from '../../../../../functions/CustomElements/button';
import Disc from '../../../../../functions/CustomElements/redesign/Disc';
import SheetHeader from '../../../../../functions/CustomElements/redesign/SheetHeader';
import TextButton from '../../../../../functions/CustomElements/redesign/TextButton';

const STATUS = {
  verified: {
    icon: 'BadgeCheck',
    tone: 'accent',
    title: 'wallet.sendPages.reviewParts.verified',
    height: 320,
  },
  incomplete: {
    icon: 'ShieldAlert',
    tone: 'warm',
    title: 'wallet.sendPages.reviewParts.verificationIncomplete',
    body: 'wallet.sendPages.reviewParts.verificationIncompleteBody',
    height: 360,
  },
  tampered: {
    icon: 'TriangleAlert',
    tone: 'danger',
    title: 'wallet.sendPages.reviewParts.addressTampered',
    body: 'wallet.sendPages.reviewParts.addressTamperedBody',
    height: 380,
  },
};

export default function VerifiedSheet({
  merchantName,
  verificationURL,
  address,
  addressTitle,
  verificationStatus = 'verified',
  setContentHeight,
  handleBackPressFunction,
}) {
  const { t } = useTranslation();
  const navigate = useNavigation();

  const status = STATUS[verificationStatus] ? verificationStatus : 'verified';
  const { icon, tone, height } = STATUS[status];

  const showLearnMore = status === 'verified' && !!verificationURL;
  const showViewAddress = !showLearnMore && !!address;

  const title = t(STATUS[status].title);
  const sub =
    status === 'verified'
      ? t(
          merchantName
            ? 'wallet.sendPages.reviewParts.verifiedBody'
            : 'wallet.sendPages.reviewParts.verifiedBodyNoName',
          { merchantName },
        )
      : t(STATUS[status].body);

  useEffect(() => {
    setContentHeight(height + (showLearnMore || showViewAddress ? 40 : 0));
  }, [height, showLearnMore, showViewAddress, setContentHeight]);

  const learnMore = () => {
    navigate.navigate('CustomWebView', {
      headerText: 'Branta',
      webViewURL: verificationURL,
    });
  };

  const viewAddress = () => {
    handleBackPressFunction(() =>
      navigate.replace('CustomHalfModal', {
        wantedContent: 'sendAddress',
        address,
        title: addressTitle,
        sliderHight: 0.6,
      }),
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.head}>
        <Disc icon={icon} size={48} iconSize={24} tone={tone} />
      </View>
      <SheetHeader afterIcon title={title} sub={sub} />
      <CustomButton
        size="regular"
        buttonStyles={styles.button}
        actionFunction={() => handleBackPressFunction()}
        textContent={t('constants.iunderstand')}
      />
      {showLearnMore ? (
        <TextButton
          align="center"
          text={t('settings.about.learnMore')}
          onPress={learnMore}
          accessibilityRole="link"
        />
      ) : showViewAddress ? (
        <TextButton
          align="center"
          text={t('wallet.sendPages.reviewParts.viewAddress')}
          onPress={viewAddress}
          accessibilityRole="link"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  head: { marginTop: 8, alignItems: 'flex-start' },
  link: { marginTop: 12, minHeight: 44, justifyContent: 'center' },
  button: { marginTop: 'auto' },
});
