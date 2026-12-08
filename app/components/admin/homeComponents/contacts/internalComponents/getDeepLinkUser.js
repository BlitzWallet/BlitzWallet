import { getSingleContact } from '../../../../../../db';
import { getCachedProfileImage } from '../../../../../functions/cachedImage';
import { IS_BLITZ_URL_REGEX } from '../../../../../constants';
import { createBlitzContact } from '../../../../../functions/contacts/contactStorage';

export default async function getDeepLinkUser({
  deepLinkContent,
  userProfile,
}) {
  try {
    if (
      /^https?:\/\//.test(deepLinkContent) &&
      !IS_BLITZ_URL_REGEX.test(deepLinkContent)
    ) {
      return {
        didWork: false,
        reason: 'errormessages.noUserFoundDeeplinkError',
      };
    }

    const deepLinkUser = deepLinkContent.split('/u/')[1];

    const rawUser = await getSingleContact(deepLinkUser);
    console.log(rawUser);
    if (rawUser.length === 0 || !rawUser)
      return new Promise(resolve =>
        resolve({
          didWork: false,
          reason: 'errormessages.noUserFoundDeeplinkError',
        }),
      );

    const user = rawUser[0];

    const newContact = createBlitzContact(user.contacts.myProfile, {
      isAdded: false,
    });

    if (userProfile.uuid === newContact.uuid) {
      return {
        didWork: false,
        reason: 'errormessages.cannotAddSelfError',
      };
    }
    // look to see if new added user has a profile iamge saved
    await getCachedProfileImage(newContact.uuid);
    return { didWork: true, reason: '', data: newContact };
  } catch (err) {
    console.log(err);
    if (err.code === 'DUPLICATE_USERNAME')
      return { didWork: false, reason: 'errormessages.duplicateUsernameError' };
    return { didWork: false, reason: 'errormessages.fullDeeplinkError' };
  }
}
