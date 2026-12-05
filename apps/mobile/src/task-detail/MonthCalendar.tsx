import { monthGrid } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";

export type MonthCalendarProps = {
	month: string;
	selected: string | null;
	today: string;
	onSelect(date: string): void;
	onMonthChange(month: string): void;
};

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

const WEEKDAYS = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
] as const;

const ROWS = 6;

function parts(date: string): [number, number, number] {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	return [year, month, day];
}

function pad(value: number, width: number): string {
	return String(value).padStart(width, "0");
}

/** "2026-11-23" → "Mon 23 Nov 2026". */
function dayName(date: string): string {
	const [year, month, day] = parts(date);
	const utc = new Date(0);
	utc.setUTCFullYear(year, month - 1, day);
	const weekday = WEEKDAYS[(utc.getUTCDay() + 6) % 7] as string;
	const monthName = MONTHS[month - 1] as string;
	return `${weekday.slice(0, 3)} ${day} ${monthName.slice(0, 3)} ${year}`;
}

function monthTitle(month: string): string {
	const [year, monthNumber] = parts(`${month}-01`);
	return `${MONTHS[monthNumber - 1]} ${year}`;
}

function shiftMonth(month: string, step: 1 | -1): string | null {
	const [year, monthNumber] = parts(`${month}-01`);
	const shifted = new Date(0);
	shifted.setUTCFullYear(year, monthNumber - 1 + step, 1);
	const shiftedYear = shifted.getUTCFullYear();
	if (shiftedYear < 1 || shiftedYear > 9999) return null;
	return `${pad(shiftedYear, 4)}-${pad(shifted.getUTCMonth() + 1, 2)}`;
}

function NavButton({
	label,
	direction,
	target,
	onPress,
}: {
	label: string;
	direction: "left" | "right";
	target: string | null;
	onPress(month: string): void;
}) {
	const disabled = target === null;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ disabled }}
			disabled={disabled}
			onPress={() => {
				if (target !== null) onPress(target);
			}}
			style={({ pressed }) => [
				styles.nav,
				pressed && styles.navPressed,
				disabled && styles.navDisabled,
			]}
		>
			<View
				style={[
					styles.chevronStroke,
					styles.chevronUp,
					direction === "right" && styles.chevronRightUp,
				]}
			/>
			<View
				style={[
					styles.chevronStroke,
					styles.chevronDown,
					direction === "right" && styles.chevronRightDown,
				]}
			/>
		</Pressable>
	);
}

export function MonthCalendar({
	month,
	selected,
	today,
	onSelect,
	onMonthChange,
}: MonthCalendarProps): React.JSX.Element {
	const weeks = monthGrid(month);
	const rows = weeks.map((week) => ({
		key: week.find((cell) => cell !== null) ?? month,
		week,
	}));
	for (let pad = 1; rows.length < ROWS; pad += 1) {
		rows.push({ key: `${month}-pad-${pad}`, week: Array<null>(7).fill(null) });
	}
	return (
		<View>
			<View style={styles.header}>
				<Text accessibilityRole="header" style={styles.title}>
					{monthTitle(month)}
				</Text>
				<View style={styles.navs}>
					<NavButton
						label="Previous month"
						direction="left"
						target={shiftMonth(month, -1)}
						onPress={onMonthChange}
					/>
					<NavButton
						label="Next month"
						direction="right"
						target={shiftMonth(month, 1)}
						onPress={onMonthChange}
					/>
				</View>
			</View>
			<View
				accessible={false}
				importantForAccessibility="no-hide-descendants"
				accessibilityElementsHidden
				style={styles.row}
			>
				{WEEKDAYS.map((weekday) => (
					<View key={weekday} style={styles.cell}>
						<Text style={styles.weekday}>{weekday.slice(0, 2)}</Text>
					</View>
				))}
			</View>
			{rows.map(({ key, week }, rowIndex) => (
				<View key={key} testID={`calendar-week-${rowIndex}`} style={styles.row}>
					{week.map((cell, index) => {
						if (cell === null) {
							return <View key={WEEKDAYS[index]} style={styles.cell} />;
						}
						const isSelected = cell === selected;
						const isToday = cell === today;
						return (
							<View key={cell} style={styles.cell}>
								<Pressable
									accessibilityRole="button"
									accessibilityLabel={dayName(cell)}
									accessibilityState={{ selected: isSelected }}
									onPress={() => onSelect(cell)}
									style={({ pressed }) => [
										styles.day,
										pressed && !isSelected && styles.dayPressed,
										isToday && styles.dayToday,
										isSelected && styles.daySelected,
									]}
								>
									<Text
										style={[
											styles.dayText,
											isSelected && styles.dayTextSelected,
										]}
									>
										{Number(cell.slice(8))}
									</Text>
								</Pressable>
							</View>
						);
					})}
				</View>
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	header: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	title: {
		flex: 1,
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	navs: {
		flexDirection: "row",
	},
	nav: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.radius.nav,
	},
	navPressed: {
		backgroundColor: theme.color.divider,
	},
	navDisabled: {
		opacity: 0.4,
	},
	chevronStroke: {
		position: "absolute",
		width: theme.size.focusRing,
		height: theme.size.pickerMark / 2,
		borderRadius: theme.size.focusRing,
		backgroundColor: theme.color.ink,
	},
	// Left chevron "‹": strokes meet at the left tip.
	chevronUp: {
		transform: [{ translateX: -1 }, { translateY: -3 }, { rotate: "45deg" }],
	},
	chevronDown: {
		transform: [{ translateX: -1 }, { translateY: 3 }, { rotate: "-45deg" }],
	},
	// Right chevron "›": mirrored.
	chevronRightUp: {
		transform: [{ translateX: 1 }, { translateY: -3 }, { rotate: "-45deg" }],
	},
	chevronRightDown: {
		transform: [{ translateX: 1 }, { translateY: 3 }, { rotate: "45deg" }],
	},
	row: {
		flexDirection: "row",
	},
	cell: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		height: theme.size.touchTarget,
	},
	weekday: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	day: {
		width: "100%",
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.radius.button,
	},
	dayPressed: {
		backgroundColor: theme.color.divider,
	},
	dayToday: {
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.ink,
	},
	daySelected: {
		backgroundColor: theme.color.ink,
	},
	dayText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	dayTextSelected: {
		color: theme.color.bg,
	},
});
