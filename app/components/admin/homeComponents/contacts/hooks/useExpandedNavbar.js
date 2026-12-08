import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import { useAppStatus } from '../../../../../../context-store/appStatus';

/**
 * Custom hook for managing profile image operations
 * Handles adding, uploading, and deleting profile images for contacts
 */
export function useExpandedNavbar() {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { isConnectedToTheInternet } = useAppStatus();
  const { updateContacts } = useGlobalContactsInfo();

  /**
   * toggle whether a contact is a favorite
   * @param {object} selectedContact - The contact object (only needed if not editing own profile)
   */
  const handleFavortie = async ({ selectedContact }) => {
    if (!isConnectedToTheInternet) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('errormessages.nointernet'),
      });
      return;
    }
    if (!selectedContact) return;
    updateContacts(list =>
      list.map(c =>
        c.uuid === selectedContact.uuid
          ? { ...c, isFavorite: !c.isFavorite }
          : c,
      ),
    );
  };

  /**
   * navigate to settings page
   * @param {object} params - Upload parameters
   * @param {object} selectedContact - The contact object (only needed if not editing own profile)
   */
  const handleSettings = ({ selectedContact }) => {
    if (!isConnectedToTheInternet) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('errormessages.nointernet'),
      });
      return;
    }
    if (!selectedContact) return;
    navigate.navigate('EditMyProfilePage', {
      pageType: 'addedContact',
      selectedAddedContact: selectedContact,
    });
  };

  return {
    handleFavortie,
    handleSettings,
  };
}
