import * as React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import HomeScreen from './Pages/Home';
import SettingsScreen from './Pages/Setting';
import TimeTableScreen from './Pages/TimeTable';
import WalletScreen from './Pages/Wallet';
// //home
// function HomeScreen() {
//   return (
//     <View style={styles.container}>
//       <Text>Home Screen</Text>
//     </View>
//   );
// }

// //settings
// function SettingsScreen() {
//   return (
//     <View style={styles.container}>
//       <Text>Settings Screen</Text>
//     </View>
//   );
// }

// //timetable
// function TimeTableScreen() {
//   return (
//     <View style={styles.container}>
//       <Text>timetable Screen</Text>
//     </View>
//   );
// }

// //wallet
// function WalletScreen() {
//   return (
//     <View style={styles.container}>
//       <Text>wallet Screen</Text>
//     </View>
//   );
// }

const Tab = createBottomTabNavigator();

export default function App() {
  return (
    <NavigationContainer>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          tabBarIcon: ({ color, size }) => {
            let iconName;

            if (route.name === 'Home') {
              iconName = 'home-outline';
            } else if (route.name === 'Settings') {
              iconName = 'settings-outline';
            } else if (route.name === 'TimeTable') {
              iconName = 'calendar-outline';
            } else if (route.name === 'Wallet') {
              iconName = 'wallet-outline';
            }

            return <Ionicons name={iconName} size={size} color={color} />;
          },
        })}
      > 
        <Tab.Screen name="TimeTable" component={TimeTableScreen} />
        <Tab.Screen name="Wallet" component={WalletScreen} />
        <Tab.Screen name="Home" component={HomeScreen} />
        <Tab.Screen name="Settings" component={SettingsScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});