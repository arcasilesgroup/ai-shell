import { command } from 'cleye';
import { execaCommand } from 'execa';
import { dim } from 'kolorist';
import { projectName } from '../helpers/constants';
import i18n from '../helpers/i18n';
import pkg from '../../package.json';

export default command(
  {
    name: 'update',
    help: {
      description: `Update ${projectName} to the latest version`,
    },
  },
  async () => {
    console.log('');
    // The name comes from package.json, so a rename or a fork cannot leave this
    // command pointing at a package that no longer exists.
    const command = `npm update -g ${pkg.name}`;
    console.log(dim(`${i18n.t('Running')}: ${command}`));
    console.log('');
    await execaCommand(command, {
      stdio: 'inherit',
      shell: process.env.SHELL || true,
    }).catch(() => {
      // No need to handle, will go to stderr
    });
    console.log('');
  }
);
