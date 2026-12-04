import * as React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

//wallet
function WalletScreen() {
  return (
    <View style={styles.container}>
      <Text>wallet Screen</Text>
    </View>
  );
}