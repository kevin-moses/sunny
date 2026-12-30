import Foundation

struct EclipseMotion {
    private static let easePerSecond: Float = 7
    private static let longestStep: Float = 0.1

    var keyboardFraction: Float = 0
    private var time: Float = 20
    private var lift: Float = 0
    private var typing: Float = 0

    private var typingTarget: Float { keyboardFraction > 0 ? 1 : 0 }

    mutating func advance(by seconds: Float) {
        let step = min(max(seconds, 0), Self.longestStep)
        time += step * EclipseTuning.speed
        let share = 1 - exp(-Self.easePerSecond * step)
        lift += (keyboardFraction - lift) * share
        typing += (typingTarget - typing) * share
    }

    mutating func settle() {
        lift = keyboardFraction
        typing = typingTarget
    }

    func frame(width: Float, height: Float) -> SunFrame {
        var frame = SunFrame()
        frame.size = SIMD2(width, height)
        frame.time = time
        frame.lift = lift
        frame.rise *= 1 + (EclipseTuning.crest - 1) * typing
        return frame
    }
}
