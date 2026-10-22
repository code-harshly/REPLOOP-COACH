import { isOnline } from '../../lib/network';
// NetInfo resolves via jest.config moduleNameMapper to src/test/netinfoMock.
import NetInfo from '@react-native-community/netinfo';

const fetchMock = NetInfo.fetch as jest.Mock;

describe('isOnline', () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('returns true when connected', async () => {
    fetchMock.mockResolvedValue({ isConnected: true });
    await expect(isOnline()).resolves.toBe(true);
  });

  it('returns false when the device reports no connection', async () => {
    fetchMock.mockResolvedValue({ isConnected: false });
    await expect(isOnline()).resolves.toBe(false);
  });

  it('assumes online when the status cannot be determined', async () => {
    fetchMock.mockRejectedValue(new Error('no native module'));
    await expect(isOnline()).resolves.toBe(true);
  });
});
